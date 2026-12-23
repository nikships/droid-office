//! One updater for the native panel and the daemon's host.update protocol.
//! Workers own no UI. Dropping a receiver cancels the transfer and makes any
//! late result incapable of triggering preparation or installation.
mod feed;
#[cfg(target_os = "macos")]
mod installer;
#[cfg(target_os = "macos")]
mod panel;
#[cfg(any(target_os = "macos", all(test, target_os = "linux")))]
mod replacement;
#[cfg(target_os = "macos")]
pub use installer::run_installer;

use feed::Offer;
use serde_json::{Value, json};
use std::{
    collections::HashSet,
    fs::{File, OpenOptions},
    io::{self, Write},
    path::PathBuf,
    sync::mpsc::{self, Receiver, TryRecvError},
    thread,
    time::{Duration, SystemTime},
};

const FIRST_CHECK: Duration = Duration::from_secs(10);
const INTERVAL: Duration = Duration::from_secs(30 * 60);

enum Event {
    Checked(Option<Offer>, bool),
    Progress(u64, u64),
    Downloaded(File),
    Ready,
}

#[derive(PartialEq, Debug)]
enum Phase {
    Idle,
    Unpackaged,
    Checking,
    Latest,
    Available,
    Downloading(u64, u64),
    Preparing,
    Restarting,
    Error(String),
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Action {
    Close,
    Later,
    Install,
    Retry,
}

pub struct Updates {
    current: String,
    app: Option<PathBuf>,
    log: PathBuf,
    phase: Phase,
    offer: Option<Offer>,
    local: bool,
    dismissed: HashSet<String>,
    paused: bool,
    due: SystemTime,
    events: Option<Receiver<io::Result<Event>>>,
    #[cfg(target_os = "macos")]
    panel: Option<panel::Panel>,
}

impl Updates {
    pub fn new(current_version: String, bundle: Option<PathBuf>, log: PathBuf) -> Self {
        Self {
            current: current_version,
            phase: if bundle.is_some() {
                Phase::Idle
            } else {
                Phase::Unpackaged
            },
            app: bundle,
            log,
            offer: None,
            local: false,
            dismissed: HashSet::new(),
            paused: false,
            due: SystemTime::now() + FIRST_CHECK,
            events: None,
            #[cfg(target_os = "macos")]
            panel: None,
        }
    }

    fn busy(&self) -> bool {
        matches!(
            self.phase,
            Phase::Checking | Phase::Downloading(..) | Phase::Preparing | Phase::Restarting
        )
    }

    fn can_install(&self) -> bool {
        self.app.is_some()
            && self.offer.is_some()
            && matches!(self.phase, Phase::Available | Phase::Error(_))
    }

    fn state(&self) -> Value {
        let current = &self.current;
        let version = self
            .offer
            .as_ref()
            .map(|o| o.version.as_str())
            .unwrap_or_default();
        let (kind, title, detail): (&str, String, String) = match &self.phase {
            Phase::Idle => (
                "idle",
                "Host desktop app".into(),
                "Check for updates to the Mac app that runs this office.".into(),
            ),
            Phase::Unpackaged => (
                "unpackaged",
                "Updates come with the packaged app".into(),
                "Updates are disabled for this run.".into(),
            ),
            Phase::Checking => ("checking", "Checking for updates…".into(), String::new()),
            Phase::Latest => (
                "latest",
                "You're up to date".into(),
                format!("Droid Office {current} is the newest version."),
            ),
            Phase::Available => (
                "available",
                format!("Droid Office {version} is available"),
                format!(
                    "You have {current}. Installing restarts the app. Workers keep running, and the office picks them back up."
                ),
            ),
            Phase::Downloading(done, total) => {
                let mb = |n: &u64| *n as f64 / 1e6;
                let detail = if let Some(percent) = (*done * 100).checked_div(*total) {
                    format!(
                        "{:.1} MB of {:.1} MB ({}%)",
                        mb(done),
                        mb(total),
                        percent.min(100)
                    )
                } else {
                    format!("{:.1} MB", mb(done))
                };
                (
                    "downloading",
                    format!("Downloading Droid Office {version}…"),
                    detail,
                )
            }
            Phase::Preparing => (
                "preparing",
                format!("Installing Droid Office {version}…"),
                "Checking the signature and getting the update ready.".into(),
            ),
            Phase::Restarting => (
                "restarting",
                "Restarting…".into(),
                "Stopping the office. Your workers keep running.".into(),
            ),
            Phase::Error(error) => (
                "error",
                if self.offer.is_some() {
                    format!("Droid Office {version} didn't install")
                } else {
                    "Couldn't check for updates".into()
                },
                error.clone(),
            ),
        };
        let mut state = json!({"supported":self.app.is_some(),"currentVersion":current,"phase":kind,"title":title,"detail":detail,"busy":self.busy(),"canInstall":self.can_install()});
        if self.offer.is_some() {
            state["version"] = json!(version);
        }
        if let Phase::Downloading(done, total) = self.phase
            && total > 0
        {
            state["progress"] = json!((done as f64 / total as f64).min(1.0));
        }
        state
    }

    pub fn remote(&mut self, command: Value) -> Result<Value, String> {
        match command["action"].as_str() {
            Some("status") => (),
            Some("check") => self.begin_check(false),
            Some("install")
                if self.can_install()
                    && self
                        .offer
                        .as_ref()
                        .is_some_and(|o| command["version"] == o.version) =>
            {
                self.install()
            }
            Some("install") => {
                return Err(
                    "The offered update changed. Check for updates again before installing.".into(),
                );
            }
            _ => return Err("Invalid update command".into()),
        }
        Ok(self.state())
    }

    pub fn check(&mut self) {
        self.local = true;
        #[cfg(target_os = "macos")]
        if let Some(panel) = &self.panel {
            panel.focus();
        }
        self.begin_check(false);
    }

    fn begin_check(&mut self, automatic: bool) {
        if self.busy() || self.app.is_none() {
            return;
        }
        self.phase = Phase::Checking;
        self.offer = None;
        let current = self.current.clone();
        let (tx, rx) = mpsc::channel();
        self.events = Some(rx);
        thread::spawn(move || {
            let _ = tx.send(Offer::check(&current).map(|o| Event::Checked(o, automatic)));
        });
    }

    fn install(&mut self) {
        let Some(offer) = self.offer.clone() else {
            return;
        };
        self.phase = Phase::Downloading(0, 0);
        let (tx, rx) = mpsc::channel();
        self.events = Some(rx);
        thread::spawn(move || {
            let _ = tx.send(offer.download(&tx).map(Event::Downloaded));
        });
    }

    fn act(&mut self, action: Action) {
        match action {
            Action::Install | Action::Retry if self.can_install() => self.install(),
            Action::Retry if matches!(self.phase, Phase::Error(_)) => self.check(),
            Action::Later if self.phase == Phase::Available => {
                if let Some(o) = &self.offer {
                    self.dismissed.insert(o.version.clone());
                }
                self.local = false;
            }
            Action::Close if !matches!(self.phase, Phase::Preparing | Phase::Restarting) => {
                self.local = false;
                if self.busy() {
                    self.phase = Phase::Idle;
                    self.offer = None;
                    self.events = None;
                    self.due = SystemTime::now() + INTERVAL;
                }
            }
            _ => (),
        }
    }

    fn receive(&mut self, event: io::Result<Event>, now: SystemTime) {
        if let Ok(Event::Progress(done, total)) = event {
            self.phase = Phase::Downloading(done, total);
            return;
        }
        self.events = None;
        self.due = now + INTERVAL;
        match event {
            Ok(Event::Checked(offer, automatic)) => {
                if automatic
                    && offer
                        .as_ref()
                        .is_some_and(|o| !self.dismissed.contains(&o.version))
                {
                    self.local = true;
                }
                self.phase = if offer.is_some() {
                    Phase::Available
                } else {
                    Phase::Latest
                };
                self.offer = offer;
            }
            Ok(Event::Downloaded(archive)) => {
                self.phase = Phase::Preparing;
                let app = self.app.clone().unwrap();
                let offer = self.offer.clone().unwrap();
                let (tx, rx) = mpsc::channel();
                self.events = Some(rx);
                thread::spawn(move || {
                    #[cfg(target_os = "macos")]
                    let result = installer::prepare(&app, offer, archive);
                    #[cfg(not(target_os = "macos"))]
                    let result = {
                        drop((app, offer, archive));
                        Err::<(), _>(io::Error::other("Installation requires macOS"))
                    };
                    let _ = tx.send(result.map(|_| Event::Ready));
                });
            }
            Ok(Event::Ready) => self.phase = Phase::Restarting,
            Ok(Event::Progress(..)) => unreachable!(),
            Err(error) => {
                if let Ok(mut log) = OpenOptions::new().create(true).append(true).open(&self.log) {
                    let _ = writeln!(log, "{now:?} {error}");
                }
                self.phase = Phase::Error(
                    error
                        .to_string()
                        .lines()
                        .map(str::trim)
                        .find(|s| !s.is_empty())
                        .unwrap_or("Unknown error")
                        .chars()
                        .take(240)
                        .collect(),
                );
            }
        }
    }

    fn schedule(&mut self, now: SystemTime, paused: bool) {
        if self.paused && !paused && now >= self.due {
            self.due = now + FIRST_CHECK;
        }
        self.paused = paused;
        if !paused && !self.local && now >= self.due {
            self.begin_check(true);
        }
    }

    /// True requests a normal worker-preserving quit. The verified installer
    /// has already arranged to relaunch the app after this process exits.
    pub fn tick(&mut self, paused: bool) -> bool {
        // A click on Cancel must win over a completion already in the queue.
        #[cfg(target_os = "macos")]
        if let Some(panel) = &self.panel
            && let Some(action) = panel.take_action(&self.state())
        {
            self.act(action);
        }
        let now = SystemTime::now();
        while let Some(rx) = &self.events {
            match rx.try_recv() {
                Ok(event) => self.receive(event, now),
                Err(TryRecvError::Empty) => break,
                Err(TryRecvError::Disconnected) => {
                    self.receive(Err(io::Error::other("Update worker stopped")), now)
                }
            }
        }
        self.schedule(now, paused);
        #[cfg(target_os = "macos")]
        {
            if self.local && !paused {
                let state = self.state();
                let panel = self.panel.get_or_insert_with(panel::Panel::new);
                panel.render(&state);
            }
            if !self.local {
                self.panel = None;
            }
        }
        self.phase == Phase::Restarting
    }
}

#[cfg(test)]
mod tests;
