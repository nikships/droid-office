//! AppKit owns the UI thread. Worker threads do blocking startup, HTTP polling
//! and restarts. Callbacks only enqueue events so presenting a sheet or closing
//! a window can never re-enter a mutable borrow of the host.
use crate::{
    menu::{self, Action, State, Tray},
    notices::Notices,
    office::{self, Office, Settings},
    tray::Status,
    updates::Updates,
    window::Window,
};
use objc2::{
    MainThreadMarker, MainThreadOnly, define_class, msg_send, rc::Retained,
    runtime::ProtocolObject, sel,
};
use objc2_app_kit::{
    NSAlert, NSApplication, NSApplicationActivationPolicy as Policy, NSApplicationDelegate,
    NSApplicationTerminateReply as Reply, NSEventType, NSMenuItem, NSOpenPanel, NSWorkspace,
    NSWorkspaceDidWakeNotification, NSWorkspaceWillSleepNotification,
};
use objc2_foundation::{
    NSDistributedNotificationCenter, NSNotification, NSObject, NSObjectProtocol, NSProcessInfo,
    NSString, NSTimer, NSURL,
};
use serde_json::{Value, json};
use std::{
    cell::RefCell,
    env,
    fs::{self, File, OpenOptions, TryLockError},
    io::Write,
    os::unix::fs::OpenOptionsExt,
    path::{Path, PathBuf},
    process::{self, Command},
    sync::{
        Arc, OnceLock,
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver, Sender},
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

pub enum Event {
    Menu(Action),
    Open(String),
    Closed,
    Focused,
    Bounds(Value),
    RendererError(String),
    ReportFailed(String),
    Quit,
    Sleep(bool),
    Lock(bool),
}
static EVENTS: OnceLock<Sender<Event>> = OnceLock::new();
pub fn send(event: Event) {
    if let Some(sender) = EVENTS.get() {
        let _ = sender.send(event);
    }
}
thread_local! {
    static HOST:RefCell<Option<Host>>=const{RefCell::new(None)};
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "DroidOfficeAppDelegate"]
    pub struct Delegate;
    unsafe impl NSObjectProtocol for Delegate {}
    unsafe impl NSApplicationDelegate for Delegate {
        #[unsafe(method(applicationDidFinishLaunching:))]
        fn launch(&self,_:&NSNotification){
            // A modal launch dialog runs a nested AppKit loop. Never unwind
            // through Objective-C if that loop receives a second launch event.
            let started=HOST.with(|slot| {
                let Ok(mut slot)=slot.try_borrow_mut() else{return false;};
                let Some(host)=slot.as_mut() else{return false;};
                host.launch();
                true
            });
            if !started{return;}
            // This delegate is retained by the host for the lifetime of the app.
            unsafe {
                NSTimer::scheduledTimerWithTimeInterval_target_selector_userInfo_repeats(
                    0.2,self,sel!(tick:),None,true);
            }
        }
        #[unsafe(method(applicationShouldHandleReopen:hasVisibleWindows:))]
        fn reopen(&self,_:&NSApplication,_:bool)->bool{
            send(Event::Open(String::new()));
            false
        }
        #[unsafe(method(applicationShouldTerminate:))]
        fn terminate(&self,_:&NSApplication)->Reply{
            HOST.with(|cell|{
                // Dock Quit, logout and shutdown also wait for the daemon.
                if let Ok(mut host)=cell.try_borrow_mut(){
                    if let Some(mut host)=host.take(){host.shutdown();}
                    Reply::TerminateNow
                }else{
                    send(Event::Quit);
                    Reply::TerminateCancel
                }
            })
        }
    }
    impl Delegate{
        #[unsafe(method(performOfficeAction:))]
        fn menu(&self,item:&NSMenuItem){
            let Some(action) = menu::action(item.tag()) else { return };
            if matches!(action, Action::Window("close-pane" | "send-home"))
                && NSApplication::sharedApplication(self.mtm()).currentEvent()
                    .is_some_and(|event| event.r#type() == NSEventType::KeyDown && event.isARepeat())
            {
                return;
            }
            send(Event::Menu(action));
        }
        #[unsafe(method(tick:))]
        fn tick(&self,_:&NSTimer){
            let quit=HOST.with(|cell|{
                let Ok(mut slot)=cell.try_borrow_mut() else{return false};
                slot.as_mut().is_some_and(Host::tick)
            });
            if quit { NSApplication::sharedApplication(self.mtm()).terminate(None); }
        }
        #[unsafe(method(sleep:))]
        fn sleep(&self,_:&NSNotification){send(Event::Sleep(true));}
        #[unsafe(method(wake:))]
        fn wake(&self,_:&NSNotification){send(Event::Sleep(false));}
        #[unsafe(method(lock:))]
        fn lock(&self,_:&NSNotification){send(Event::Lock(true));}
        #[unsafe(method(unlock:))]
        fn unlock(&self,_:&NSNotification){send(Event::Lock(false));}
    }
);

fn activate(mtm: MainThreadMarker) {
    let app = NSApplication::sharedApplication(mtm);
    if app.isHidden() {
        app.unhide(None);
    }
    app.activate();
}

fn dialog(mtm: MainThreadMarker, title: &str, detail: &str, buttons: &[&str]) -> isize {
    activate(mtm);
    let alert = NSAlert::new(mtm);
    alert.setMessageText(&NSString::from_str(title));
    alert.setInformativeText(&NSString::from_str(detail));
    for label in buttons {
        alert.addButtonWithTitle(&NSString::from_str(label));
    }
    alert.runModal() - 1000
}

fn choose(mtm: MainThreadMarker, settings: &Settings) -> Option<PathBuf> {
    let default = office::default_office_dir();
    let initial = settings.office_dir.as_ref().unwrap_or(&default);
    if settings.office_dir.is_none()
        && dialog(
            mtm,
            "Where does your office live?",
            "Choose a folder where you already ran Droid Office to keep your floors, workers and Whiteboards. You can change it later from Office → Change Office Folder….",
            &["Use ~/droid-office", "Choose Folder…"],
        ) != 1
    {
        return Some(default);
    }
    let panel = NSOpenPanel::openPanel(mtm);
    panel.setTitle(Some(&NSString::from_str("Choose the office folder")));
    panel.setCanChooseDirectories(true);
    panel.setCanChooseFiles(false);
    panel.setCanCreateDirectories(true);
    panel.setDirectoryURL(Some(&NSURL::fileURLWithPath(&NSString::from_str(
        &initial.to_string_lossy(),
    ))));
    if panel.runModal() == 1 {
        return panel.URL()?.path().map(|s| PathBuf::from(s.to_string()));
    }
    settings.office_dir.is_none().then_some(default)
}

fn reveal(file: &Path) {
    let _ = Command::new("/usr/bin/open")
        .arg("-R")
        .arg(file)
        .spawn()
        .map(|mut child| thread::spawn(move || child.wait()));
}

fn gpu_report(logs: &Path, web: Receiver<String>) -> std::io::Result<()> {
    let path = logs.join("gpu.log");
    let mut report = tempfile::NamedTempFile::new_in(logs)?;
    writeln!(
        report,
        "Droid Office GPU report, {}",
        objc2_foundation::NSDate::date().description()
    )?;
    writeln!(report, "Renderer: WKWebView")?;
    let info = web
        .recv_timeout(Duration::from_secs(2))
        .unwrap_or_else(|_| "WebGL details unavailable".into());
    writeln!(report, "{info}")?;
    // system_profiler can include display serial numbers. Only include the
    // graphics hardware and driver capabilities needed to diagnose rendering.
    if let Ok(data) = Command::new("/usr/sbin/system_profiler")
        .env("LC_ALL", "C")
        .arg("SPDisplaysDataType")
        .output()
    {
        for line in String::from_utf8_lossy(&data.stdout).lines().map(str::trim) {
            if [
                "Chipset Model:",
                "Metal Support:",
                "Metal Family:",
                "Total Number of Cores:",
                "VRAM",
                "Device ID:",
            ]
            .iter()
            .any(|key| line.starts_with(key))
            {
                writeln!(report, "{line}")?;
            }
        }
    }
    report.persist(&path)?;
    reveal(&path);
    Ok(())
}

fn move_to_applications(mtm: MainThreadMarker, bundle: &Path) -> bool {
    if bundle.ancestors().any(|p| p.ends_with("Applications")) {
        return false;
    }
    if dialog(
        mtm,
        "Move Droid Office to your Applications folder?",
        "Keeping the app on a disk image prevents updates and can interrupt worker terminals when the image is ejected.",
        &["Move to Applications", "Not Now"],
    ) != 0
    {
        return false;
    }
    let result = (|| -> std::io::Result<()> {
        let destination = Path::new("/Applications/Droid Office.app");
        if destination.try_exists()? {
            return Err(std::io::Error::other("Droid Office is already installed."));
        }
        let stage = tempfile::tempdir_in("/Applications")?;
        let app = stage.path().join("Droid Office.app");
        if !Command::new("/usr/bin/ditto")
            .arg(bundle)
            .arg(&app)
            .status()?
            .success()
            || !Command::new("/usr/bin/codesign")
                .args(["--verify", "--deep", "--strict"])
                .arg(&app)
                .status()?
                .success()
        {
            return Err(std::io::Error::other(
                "Couldn't copy or verify the application.",
            ));
        }
        fs::rename(app, destination)?;
        // Open the verified copy before acquiring the profile lock.
        if !Command::new("/usr/bin/open")
            .arg("-n")
            .arg(destination)
            .status()?
            .success()
        {
            return Err(std::io::Error::other("Open Droid Office in Applications."));
        }
        Ok(())
    })();
    if let Err(e) = result {
        dialog(
            mtm,
            "Couldn't move Droid Office",
            &format!("{e}\nDrag it into Applications from the Finder instead."),
            &["OK"],
        );
        return false;
    }
    true
}

struct Host {
    mtm: MainThreadMarker,
    events: Receiver<Event>,
    data: PathBuf,
    logs: PathBuf,
    isolated: bool,
    settings: Settings,
    window: Option<Window>,
    wanted: bool,
    fragment: String,
    office: Option<Office>,
    starting: Option<JoinHandle<Result<Office, String>>>,
    cancelled: Arc<AtomicBool>,
    check: Option<JoinHandle<Option<Status>>>,
    status: Option<Status>,
    next_check: Instant,
    tray: Tray,
    notices: Notices,
    updates: Updates,
    sleeping: bool,
    locked: bool,
    stop_workers: bool,
}
impl Host {
    fn launch(&mut self) {
        self.paint();
        if !self.wanted {
            self.policy(Policy::Accessory);
        }
        if !self.isolated && self.settings.office_dir.is_none() {
            self.settings.office_dir = choose(self.mtm, &self.settings);
            self.save();
        }
        if self.wanted {
            self.show("");
        } else {
            self.start(true);
        }
        if self.settings.notify {
            self.notices.authorize();
        }
    }
    fn policy(&self, p: Policy) {
        let app = NSApplication::sharedApplication(self.mtm);
        if app.activationPolicy() != p {
            app.setActivationPolicy(p);
        }
        if p == Policy::Regular {
            activate(self.mtm);
        }
    }
    fn save(&self) {
        if let Err(e) = self.settings.save(&self.data) {
            eprintln!("Cannot save settings: {e}");
        }
    }
    fn start(&mut self, keep_workers: bool) {
        if self.starting.is_some() {
            return;
        }
        self.status = None;
        self.check = None;
        self.notices.reset();
        if let Some(window) = &self.window {
            window.message("Opening the office…", "");
        }
        let mut old = self.office.take();
        let settings = self.settings.clone();
        let (data, logs, isolated) = (self.data.clone(), self.logs.clone(), self.isolated);
        let cancelled = self.cancelled.clone();
        self.starting = Some(thread::spawn(move || {
            if let Some(ref mut previous) = old {
                previous.stop(keep_workers);
            }
            drop(old);
            Office::open(&settings, &data, &logs, isolated, &cancelled)
        }));
        self.paint();
    }
    fn show(&mut self, hash: &str) {
        self.wanted = true;
        self.notices.clear();
        self.policy(Policy::Regular);
        let new = self.window.is_none();
        let w = self.window.get_or_insert_with(|| {
            Window::new(
                self.mtm,
                self.settings.companion_bounds.clone(),
                self.isolated,
            )
        });
        w.show();
        if let Some(office) = &self.office {
            if new || !hash.is_empty() {
                w.load(office.port, hash);
            }
        } else {
            if !hash.is_empty() {
                self.fragment = hash.into();
            }
            w.message("Opening the office…", "");
            self.start(true);
        }
    }
    fn paint(&mut self) {
        let state = if self.starting.is_some() {
            State::Starting
        } else if let Some(o) = &self.office {
            State::Running {
                external: !o.owned(),
            }
        } else {
            State::Stopped
        };
        self.tray.render(
            state,
            self.status.as_ref(),
            self.window.is_some(),
            self.settings.notify,
        );
    }
    fn error(&mut self, title: &str, detail: &str, opening: bool) {
        self.office = None;
        self.status = None;
        self.check = None;
        self.notices.reset();
        self.paint();
        if let Some(w) = &self.window {
            w.message(title, detail);
        }
        match dialog(
            self.mtm,
            title,
            detail,
            &[
                if opening { "Try Again" } else { "Restart" },
                "Show Log",
                "Quit",
            ],
        ) {
            0 => self.start(true),
            1 => reveal(&self.logs.join("office.log")),
            _ => send(Event::Quit),
        }
    }
    fn poll(&mut self, paused: bool) {
        if self.starting.as_ref().is_some_and(JoinHandle::is_finished) {
            let result = self
                .starting
                .take()
                .unwrap()
                .join()
                .unwrap_or_else(|_| Err("The launch thread stopped.".into()));
            match result {
                Ok(office) => {
                    if let Some(window) = &self.window {
                        window.load(office.port, &self.fragment);
                    }
                    self.fragment.clear();
                    self.office = Some(office);
                    self.next_check = Instant::now();
                    self.paint();
                }
                Err(e) => self.error("The office didn't open", &e, true),
            }
        }
        let Some(office) = &mut self.office else {
            return;
        };
        office.pump(|command| self.updates.remote(command));
        match office.try_wait() {
            Ok(Some(exit)) => {
                return self.error(
                    "The office stopped",
                    &format!("{exit} — see {}", self.logs.join("office.log").display()),
                    false,
                );
            }
            Err(e) => return self.error("The office stopped", &e.to_string(), false),
            Ok(None) => {}
        }
        if paused {
            return;
        }
        if self.check.as_ref().is_some_and(JoinHandle::is_finished) {
            self.status = self.check.take().unwrap().join().ok().flatten();
            if let Some(status) = &self.status {
                self.notices.refresh(
                    status,
                    self.settings.notify,
                    self.window.as_ref().is_some_and(Window::focused),
                );
            }
            self.paint();
        } else if self.check.is_none() && Instant::now() >= self.next_check {
            let port = office.port;
            self.check = Some(thread::spawn(move || {
                office::status(port).as_ref().and_then(Status::parse)
            }));
            self.next_check = Instant::now() + Duration::from_secs(5);
        }
    }
    fn menu(&mut self, action: Action) {
        match action {
            Action::Open => self.show(""),
            Action::Leave => {
                if self.window.is_none() {
                    return;
                }
                if !self.settings.menu_bar_explained {
                    let choice = dialog(
                        self.mtm,
                        "Cmd+Q closes the window and keeps the office running",
                        "Workers keep working, and phones and browsers stay connected. Open Droid Office again from the menu bar. Press Option+Cmd+Q to quit.",
                        &["Keep Running in Menu Bar", "Stop the Office and Quit"],
                    );
                    self.settings.menu_bar_explained = true;
                    self.save();
                    if choice == 1 {
                        return send(Event::Quit);
                    }
                }
                if let Some(w) = &self.window {
                    w.close();
                }
            }
            Action::Quit => send(Event::Quit),
            Action::Stop => {
                if self.office.as_ref().is_some_and(Office::owned)
                    && dialog(
                        self.mtm,
                        "Stop every worker and quit?",
                        "The workers’ terminals will end with the office.",
                        &["Cancel", "Stop Workers and Quit"],
                    ) == 1
                {
                    self.stop_workers = true;
                    send(Event::Quit);
                }
            }
            Action::Update => {
                activate(self.mtm);
                self.updates.check();
            }
            Action::Notify => {
                self.settings.notify = !self.settings.notify;
                if self.settings.notify {
                    self.notices.authorize();
                } else {
                    self.notices.clear();
                }
                self.save();
                self.paint();
            }
            Action::Quick => {
                if let Err(e) = office::quick_send(&self.data, self.isolated) {
                    dialog(self.mtm, "Could not open Droid Quick Send", &e, &["OK"]);
                }
            }
            Action::Restart => self.start(true),
            Action::Folder => {
                if self.starting.is_some() {
                    return;
                }
                if let Some(dir) = choose(self.mtm, &self.settings)
                    && self.settings.office_dir.as_ref() != Some(&dir)
                {
                    self.settings.office_dir = Some(dir);
                    self.save();
                    if let Some(office) = &self.office
                        && !office.owned()
                    {
                        dialog(
                            self.mtm,
                            "Saved",
                            &format!(
                                "This office was already running on {}. Stop it before opening the new folder.",
                                office.url()
                            ),
                            &["OK"],
                        );
                    } else {
                        self.start(false);
                    }
                }
            }
            Action::Log => reveal(&self.logs.join("office.log")),
            Action::Gpu => {
                let (tx, rx) = mpsc::channel();
                if let Some(window) = &self.window {
                    window.gpu_info(tx);
                }
                let logs = self.logs.clone();
                thread::spawn(move || {
                    if let Err(error) = gpu_report(&logs, rx) {
                        send(Event::ReportFailed(error.to_string()));
                    }
                });
            }
            Action::Close => {
                if let Some(w) = &self.window {
                    w.close();
                }
            }
            Action::Window(name) => {
                if let Some(w) = &self.window
                    && w.focused()
                {
                    w.command(name);
                } else if name == "close-pane"
                    && let Some(key) = NSApplication::sharedApplication(self.mtm).keyWindow()
                {
                    key.performClose(None);
                }
            }
        }
    }
    fn tick(&mut self) -> bool {
        while let Ok(e) = self.events.try_recv() {
            match e {
                Event::Quit => return true,
                Event::Menu(action) => self.menu(action),
                Event::Open(hash) => self.show(&hash),
                Event::Closed => {
                    self.window = None;
                    self.wanted = false;
                    self.policy(Policy::Accessory);
                    self.paint();
                }
                Event::Focused => self.notices.clear(),
                Event::Bounds(value) => {
                    self.settings.companion_bounds = Some(value);
                    self.save();
                }
                Event::ReportFailed(error) => {
                    dialog(self.mtm, "Could not save the GPU report", &error, &["OK"]);
                }
                Event::RendererError(reason) => {
                    if let Some(o) = &mut self.office {
                        o.report_error("renderer-crashed", &reason, None);
                    }
                }
                Event::Sleep(flag) => {
                    self.sleeping = flag;
                    self.next_check = Instant::now();
                }
                Event::Lock(flag) => {
                    self.locked = flag;
                    self.next_check = Instant::now();
                }
            }
        }
        let reopen = self.data.join("reopen");
        if reopen.exists() && fs::remove_file(reopen).is_ok() {
            self.show("");
        }
        let paused = self.sleeping || self.locked;
        self.poll(paused);
        if let Some(window) = &self.window {
            window.tick();
        }
        if self.updates.tick(paused) {
            let _ = fs::write(
                self.data.join("update-windows.json"),
                json!({"open":self.window.is_some()}).to_string(),
            );
            return true;
        }
        false
    }
    fn shutdown(&mut self) {
        self.cancelled.store(true, Ordering::Relaxed);
        if let Some(handle) = self.starting.take() {
            let _ = handle.join();
        }
        if let Some(office) = &mut self.office {
            office.stop(!self.stop_workers);
        }
        self.notices.clear();
    }
}

fn watch_power(delegate: &Delegate) {
    // The app retains the observer until the process exits. Workspace
    // notifications are local; distributed screen events only pause polling.
    unsafe {
        let workspace = NSWorkspace::sharedWorkspace().notificationCenter();
        workspace.addObserver_selector_name_object(
            delegate,
            sel!(sleep:),
            Some(NSWorkspaceWillSleepNotification),
            None,
        );
        workspace.addObserver_selector_name_object(
            delegate,
            sel!(wake:),
            Some(NSWorkspaceDidWakeNotification),
            None,
        );
        let center = NSDistributedNotificationCenter::defaultCenter();
        center.addObserver_selector_name_object(
            delegate,
            sel!(lock:),
            Some(&NSString::from_str("com.apple.screenIsLocked")),
            None,
        );
        center.addObserver_selector_name_object(
            delegate,
            sel!(unlock:),
            Some(&NSString::from_str("com.apple.screenIsUnlocked")),
            None,
        );
    }
}

fn take_window_state(data: &Path) -> Option<bool> {
    let path = data.join("update-windows.json");
    let raw = fs::read(&path).ok()?;
    fs::remove_file(path).ok()?;
    serde_json::from_slice::<Value>(&raw).ok()?["open"].as_bool()
}

fn acquire(data: &Path, quick: bool) -> std::io::Result<Option<File>> {
    fs::create_dir_all(data)?;
    let file = OpenOptions::new()
        .mode(0o600)
        .write(true)
        .create(true)
        .truncate(false)
        .custom_flags(libc::O_NOFOLLOW)
        .open(data.join("host.lock"))?;
    match file.try_lock() {
        Ok(()) => Ok(Some(file)),
        Err(TryLockError::WouldBlock) => {
            if !quick {
                OpenOptions::new()
                    .create_new(true)
                    .write(true)
                    .open(data.join("reopen"))
                    .ok();
            }
            Ok(None)
        }
        Err(TryLockError::Error(err)) => Err(err),
    }
}

fn app_bundle() -> Option<PathBuf> {
    let exe = env::current_exe().ok()?;
    exe.ancestors()
        .nth(3)
        .filter(|p| p.extension().is_some_and(|ext| ext == "app"))
        .map(Path::to_path_buf)
}

fn version(bundle: Option<&Path>) -> Result<String, String> {
    let root = match bundle {
        Some(path) => path.join("Contents/Resources/app"),
        None => Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."),
    };
    let contents = fs::read(root.join("package.json")).map_err(|e| e.to_string())?;
    let pkg = serde_json::from_slice::<Value>(&contents).map_err(|e| e.to_string())?;
    pkg["version"]
        .as_str()
        .map(str::to_owned)
        .ok_or_else(|| "Missing app version".into())
}

fn start(
    mtm: MainThreadMarker,
    check: bool,
    data: &Path,
    logs: &Path,
    isolated: bool,
    quick: bool,
) -> Result<(), String> {
    let info = NSProcessInfo::processInfo();
    let macos = info.operatingSystemVersion();
    if macos.majorVersion < 14 || !cfg!(target_arch = "aarch64") {
        return Err("Droid Office needs an Apple silicon Mac running macOS 14 or later.".into());
    }
    let bundle = app_bundle();
    let version = version(bundle.as_deref())?;
    let app = NSApplication::sharedApplication(mtm);
    if check {
        let node = office::startup_check()?;
        let launch = env::args().any(|a| a == "--check-office");
        let temp = launch
            .then(tempfile::tempdir)
            .transpose()
            .map_err(|e| e.to_string())?;
        let mut smoke = temp
            .as_ref()
            .map(|dir| Office::smoke(dir.path()))
            .transpose()?;
        let port = smoke
            .as_ref()
            .map(|office| office.port)
            .or_else(|| isolated.then(|| Settings::load(data).port).flatten());
        if port == Some(4600) {
            return Err("An isolated check cannot use the owner's default port".into());
        }
        let result = Window::startup_check(mtm, port);
        if let Some(office) = smoke.as_mut() {
            office.stop(false);
        }
        result?;
        println!(
            "startup-check ok {}",
            json!({"version":version,"macos":macos.majorVersion,"arch":"arm64","node":node,"webkit":true,"dashboard":port.is_some(),"rustListener":launch})
        );
        return Ok(());
    }
    if !isolated
        && let Some(path) = &bundle
        && move_to_applications(mtm, path)
    {
        return Ok(());
    }
    let Some(_lock) = acquire(data, quick).map_err(|e| e.to_string())? else {
        return Ok(());
    };
    fs::create_dir_all(logs).map_err(|e| e.to_string())?;
    let wanted = take_window_state(data).unwrap_or(!quick);
    let (tx, events) = mpsc::channel();
    EVENTS.set(tx).expect("one application per process");
    let delegate: Retained<Delegate> = unsafe { msg_send![Delegate::alloc(mtm), init] };
    app.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
    app.setActivationPolicy(if wanted {
        Policy::Regular
    } else {
        Policy::Accessory
    });
    watch_power(&delegate);
    menu::install(&app, &delegate);
    let notices = Notices::new(bundle.is_some() && !isolated);
    let updates = Updates::new(
        version.clone(),
        bundle.filter(|_| !isolated),
        logs.join("updates.log"),
    );
    let host = Host {
        mtm,
        events,
        data: data.into(),
        logs: logs.into(),
        isolated,
        settings: Settings::load(data),
        window: None,
        wanted,
        fragment: String::new(),
        office: None,
        starting: None,
        cancelled: Arc::new(AtomicBool::new(false)),
        check: None,
        status: None,
        next_check: Instant::now(),
        tray: Tray::new(delegate, version),
        notices,
        updates,
        sleeping: false,
        locked: false,
        stop_workers: false,
    };
    HOST.set(Some(host));
    app.run();
    Ok(())
}

pub fn run() {
    let mtm = MainThreadMarker::new().expect("AppKit starts on the main thread");
    let args = env::args().collect::<Vec<_>>();
    let check = args.iter().any(|a| a == "--startup-check");
    let quick = args.iter().any(|a| a == "--quick-send");
    let profile = args.iter().find_map(|a| a.strip_prefix("--user-data-dir="));
    let library = env::home_dir()
        .expect("macOS home directory")
        .join("Library");
    let (data, logs) = if let Some(path) = profile {
        if path.is_empty() {
            eprintln!("--user-data-dir requires a folder");
            process::exit(1);
        }
        (PathBuf::from(path), Path::new(path).join("logs"))
    } else {
        (
            library.join("Application Support/com.nikships.droid-office"),
            library.join("Logs/Droid Office"),
        )
    };
    if let Err(detail) = start(mtm, check, &data, &logs, profile.is_some(), quick) {
        eprintln!("Droid Office startup failed: {detail}");
        let _ = fs::create_dir_all(&logs);
        if let Ok(mut f) = OpenOptions::new()
            .create(true)
            .append(true)
            .mode(0o600)
            .open(logs.join("startup.log"))
        {
            let _ = writeln!(f, "{:?} {detail}", std::time::SystemTime::now());
        }
        if !check {
            dialog(mtm, "Droid Office couldn't start", &detail, &["Quit"]);
        }
        process::exit(1);
    }
}
