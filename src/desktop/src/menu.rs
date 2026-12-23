//! Menu commands never come from the WebView. AppKit forwards editing actions
//! to its current first responder (including panels and native text fields).
use crate::app::Delegate;
use crate::tray::Status;
use objc2::{AnyThread, MainThreadMarker, MainThreadOnly, rc::Retained, runtime::Sel, sel};
use objc2_app_kit::{
    NSApplication, NSCellImagePosition, NSEventModifierFlags as Keys, NSImage, NSMenu, NSMenuItem,
    NSStatusBar, NSStatusItem, NSVariableStatusItemLength,
};
use objc2_foundation::{NSData, NSSize, NSString};

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Action {
    Open,
    Leave,
    Quit,
    Stop,
    Update,
    Notify,
    Quick,
    Restart,
    Folder,
    Log,
    Gpu,
    Close,
    Window(&'static str),
}
use Action::*;

const ACTIONS: &[Action] = &[
    Open,
    Leave,
    Quit,
    Stop,
    Update,
    Notify,
    Quick,
    Restart,
    Folder,
    Log,
    Gpu,
    Close,
    Window("reload"),
    Window("force-reload"),
    Window("actual-size"),
    Window("fullscreen"),
    Window("minimize"),
    Window("zoom"),
    Window("close-pane"),
    Window("send-home"),
    Window("auto-layout"),
];
pub fn action(tag: isize) -> Option<Action> {
    ACTIONS.get(tag as usize).copied()
}

struct Menu<'a> {
    delegate: &'a Delegate,
    menu: Retained<NSMenu>,
}
impl<'a> Menu<'a> {
    fn new(delegate: &'a Delegate) -> Self {
        Self {
            delegate,
            menu: NSMenu::new(delegate.mtm()),
        }
    }
    fn sub(&self, title: &str) -> Self {
        let sub = Self::new(self.delegate);
        let item = NSMenuItem::new(self.delegate.mtm());
        sub.menu.setTitle(&NSString::from_str(title));
        item.setSubmenu(Some(&sub.menu));
        self.menu.addItem(&item);
        sub
    }
    fn gap(&self) {
        self.menu
            .addItem(&NSMenuItem::separatorItem(self.delegate.mtm()));
    }
    fn native(&self, label: &str, key: &str, sel: Sel) -> Retained<NSMenuItem> {
        // Every selector here is a standard responder-chain action with one sender.
        unsafe {
            self.menu.addItemWithTitle_action_keyEquivalent(
                &NSString::from_str(label),
                Some(sel),
                &NSString::from_str(key),
            )
        }
    }
    fn add(&self, label: &str, key: &str, action: Action) -> Retained<NSMenuItem> {
        let item = self.native(label, key, sel!(performOfficeAction:));
        item.setTag(ACTIONS.iter().position(|a| *a == action).unwrap() as isize);
        // The app retains the delegate for its full lifetime.
        unsafe { item.setTarget(Some(self.delegate)) };
        item
    }
    fn info(&self, text: &str) {
        let item = NSMenuItem::new(self.delegate.mtm());
        item.setTitle(&NSString::from_str(text));
        item.setEnabled(false);
        self.menu.addItem(&item);
    }
}

pub fn install(app: &NSApplication, delegate: &Delegate) {
    let bar = Menu::new(delegate);
    let main = bar.sub("Droid Office");
    main.native(
        "About Droid Office",
        "",
        sel!(orderFrontStandardAboutPanel:),
    );
    main.add("Check for Updates…", "", Update);
    main.gap();
    app.setServicesMenu(Some(&main.sub("Services").menu));
    main.gap();
    main.native("Hide Droid Office", "h", sel!(hide:));
    main.native("Hide Others", "h", sel!(hideOtherApplications:))
        .setKeyEquivalentModifierMask(Keys::Command | Keys::Option);
    main.native("Show All", "", sel!(unhideAllApplications:));
    main.gap();
    main.add("Close to Menu Bar", "q", Leave);
    main.add("Quit Droid Office", "q", Quit)
        .setKeyEquivalentModifierMask(Keys::Command | Keys::Option);

    let edit = bar.sub("Edit");
    edit.native("Undo", "z", sel!(undo:));
    edit.native("Redo", "Z", sel!(redo:));
    edit.gap();
    edit.native("Cut", "x", sel!(cut:));
    edit.native("Copy", "c", sel!(copy:));
    edit.native("Paste", "v", sel!(paste:));
    edit.native("Paste and Match Style", "v", sel!(pasteAsPlainText:))
        .setKeyEquivalentModifierMask(Keys::Command | Keys::Option | Keys::Shift);
    edit.native("Delete", "", sel!(delete:));
    edit.native("Select All", "a", sel!(selectAll:));

    let office = bar.sub("Office");
    office.add("Quick Send to Orchestrator…", "", Quick);
    office.add("Restart Office", "", Restart);
    office.add("Change Office Folder…", "", Folder);
    office.gap();
    office.add("Show Office Log", "", Log);
    office.add("Show GPU Report", "", Gpu);

    let view = bar.sub("View");
    view.add("Reload", "r", Window("reload"));
    view.add("Force Reload", "R", Window("force-reload"));
    view.add("Actual Size", "0", Window("actual-size"));
    view.gap();
    view.add("Toggle Full Screen", "f", Window("fullscreen"))
        .setKeyEquivalentModifierMask(Keys::Command | Keys::Control);

    let window = bar.sub("Window");
    window.add("Minimize", "m", Window("minimize"));
    window.add("Zoom", "", Window("zoom"));
    window.gap();
    window.add("Close Pane", "w", Window("close-pane"));
    window.add("Send Home…", "W", Window("send-home"));
    window.add("Auto Layout", "`", Window("auto-layout"));
    window.add("Close Window", "", Close);
    window.gap();
    window.native("Bring All to Front", "", sel!(arrangeInFront:));
    app.setWindowsMenu(Some(&window.menu));
    app.setMainMenu(Some(&bar.menu));
}

#[derive(PartialEq, Clone, Copy)]
pub enum State {
    Starting,
    Stopped,
    Running { external: bool },
}
#[derive(PartialEq)]
struct View {
    lines: Vec<String>,
    badge: String,
    state: State,
    notify: bool,
}

pub struct Tray {
    item: Retained<NSStatusItem>,
    delegate: Retained<Delegate>,
    version: String,
    previous: Option<View>,
}
impl Tray {
    pub fn new(delegate: Retained<Delegate>, version: String) -> Self {
        Self {
            item: NSStatusBar::systemStatusBar().statusItemWithLength(NSVariableStatusItemLength),
            delegate,
            version,
            previous: None,
        }
    }
    pub fn render(&mut self, state: State, status: Option<&Status>, window: bool, notify: bool) {
        let lines = match state {
            State::Starting => vec!["The office is starting…".into()],
            State::Stopped => vec!["The office is stopped".into()],
            State::Running { external } => {
                let mut lines = status
                    .map_or_else(|| vec!["The office is running".into()], |s| s.lines(window));
                if external {
                    lines.push("Started outside the app".into());
                }
                lines
            }
        };
        let view = View {
            lines,
            badge: status.map(Status::badge).unwrap_or_default(),
            state,
            notify,
        };
        if self.previous.as_ref() == Some(&view) {
            return;
        }
        let running = matches!(state, State::Running { .. });
        let owned = state == State::Running { external: false };
        let mtm: MainThreadMarker = self.delegate.mtm();
        let badge = NSString::from_str(&view.badge);
        if let Some(button) = self.item.button(mtm) {
            let icon: &[u8] = if running {
                include_bytes!("../running.png")
            } else {
                include_bytes!("../stopped.png")
            };
            if let Some(image) = NSImage::initWithData(NSImage::alloc(), &NSData::with_bytes(icon))
            {
                image.setSize(NSSize::new(18., 18.));
                button.setImage(Some(&image));
                button.setImagePosition(NSCellImagePosition::ImageLeft);
            }
            button.setTitle(&badge);
            button.setToolTip(Some(&NSString::from_str(&format!(
                "Droid Office\n{}",
                view.lines.join("\n")
            ))));
        }
        NSApplication::sharedApplication(mtm)
            .dockTile()
            .setBadgeLabel(Some(&badge));
        let menu = Menu::new(&self.delegate);
        menu.menu.setAutoenablesItems(false);
        for line in &view.lines {
            menu.info(line);
        }
        menu.gap();
        menu.add("Open Droid Office", "", Open)
            .setEnabled(state != State::Starting);
        menu.add("Quick Send to Orchestrator…", "", Quick)
            .setEnabled(running);
        menu.gap();
        menu.add(
            if state == State::Stopped {
                "Start Office"
            } else {
                "Restart Office"
            },
            "",
            Restart,
        )
        .setEnabled(owned || state == State::Stopped);
        menu.gap();
        let n = menu.add("Notify When Workers Wait on You", "", Notify);
        n.setState(isize::from(notify));
        n.setSubtitle(Some(&NSString::from_str(
            "When the window is closed or unfocused",
        )));
        menu.add("Check for Updates…", "", Update)
            .setSubtitle(Some(&NSString::from_str(&format!(
                "Version {}",
                self.version
            ))));
        menu.gap();
        menu.add("Quit Droid Office", "", Quit);
        menu.add("Quit and Stop Workers…", "", Stop)
            .setEnabled(owned);
        self.item.setMenu(Some(&menu.menu));
        self.previous = Some(view);
    }
}
