use crate::{
    call::{Office, Signal},
    delivery,
    web::Call,
};
use objc2::{
    AnyThread, MainThreadMarker, MainThreadOnly, Message, define_class, msg_send,
    rc::Retained,
    runtime::{ProtocolObject, Sel},
    sel,
};
use objc2_app_kit::*;
use objc2_foundation::{
    NSBundle, NSDate, NSDictionary, NSNotification, NSObject, NSObjectProtocol, NSPoint, NSRect,
    NSSize, NSString, NSTimer, NSURL, ns_string,
};
use std::{
    cell::{Cell, RefCell},
    collections::VecDeque,
    env, fs,
    path::PathBuf,
    process::Command,
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

const UNAVAILABLE: &str = "Couldn’t reach Droid Office. Open it and try again.";

struct Host {
    file: PathBuf,
    isolated: bool,
    bundle: Option<Retained<NSURL>>,
}

impl Host {
    fn new() -> Self {
        let profile =
            env::args().find_map(|arg| arg.strip_prefix("--user-data-dir=").map(PathBuf::from));
        let isolated = profile.is_some();
        let dir = profile.unwrap_or_else(|| {
            env::home_dir()
                .unwrap()
                .join("Library/Application Support/com.nikships.droid-office")
        });
        let mut url = Some(NSBundle::mainBundle().bundleURL());
        for _ in 0..3 {
            url = url.and_then(|u| u.URLByDeletingLastPathComponent());
        }
        let bundle = url.filter(|url| {
            NSBundle::bundleWithURL(url)
                .and_then(|b| b.bundleIdentifier())
                .is_some_and(|id| id.to_string() == "com.nikships.droid-office")
        });
        Self {
            file: dir.join("quick-send.json"),
            isolated,
            bundle,
        }
    }
    fn owner(&self, app: &NSRunningApplication) -> bool {
        !app.isTerminated()
            && self
                .bundle
                .as_ref()
                .is_none_or(|host| app.bundleURL().as_ref() == Some(host))
    }
    fn endpoint(&self) -> Option<u16> {
        let office = Office::read(&fs::read(&self.file).ok()?, self.isolated)?;
        let app = NSRunningApplication::runningApplicationWithProcessIdentifier(office.pid)?;
        self.owner(&app).then_some(office.port)
    }
    fn wake(&self) -> bool {
        if self.isolated {
            return false;
        }
        let Some(path) = self.bundle.as_ref().and_then(|u| u.path()) else {
            return false;
        };
        if NSWorkspace::sharedWorkspace()
            .runningApplications()
            .iter()
            .any(|a| self.owner(&a))
        {
            return true;
        }
        Command::new("/usr/bin/open")
            .arg("-g")
            .arg(path.to_string())
            .args(["--args", "--quick-send"])
            .status()
            .is_ok_and(|s| s.success())
    }
}

#[derive(Clone, Copy)]
enum Event {
    Show,
    Reopen,
    Blur,
    Escape,
    Send,
    Phone,
    Remove(usize),
    Paste,
    Moved,
    Edit,
}

thread_local! {
    static APP:RefCell<Option<Composer>>=const{RefCell::new(None)};
    static TIMER:RefCell<Option<Retained<NSTimer>>>=const{RefCell::new(None)};
    static EVENTS:RefCell<VecDeque<Event>>=const{RefCell::new(VecDeque::new())};
    static IN_CALL:Cell<bool>=const{Cell::new(false)};
}

fn enqueue(event: Event) {
    EVENTS.with_borrow_mut(|queue| queue.push_back(event));
    TIMER.with_borrow(|timer| {
        if let Some(timer) = timer {
            timer.setFireDate(&NSDate::date());
        }
    });
}

define_class!(
    #[unsafe(super(NSWindow))]
    #[thread_kind=MainThreadOnly]
    #[name="DroidQuickWindow"]
    struct QuickWindow;
    impl QuickWindow {
        #[unsafe(method(canBecomeKeyWindow))]
        fn key(&self)->bool{true}
        #[unsafe(method(canBecomeMainWindow))]
        fn main_window(&self)->bool{true}
        #[unsafe(method(accessibilityPerformCancel))]
        fn cancel(&self)->bool{enqueue(Event::Escape);true}
        #[unsafe(method(sendEvent:))]
        fn event(&self,event:&NSEvent){
            if event.r#type()==NSEventType::KeyDown && event.keyCode()==53 {
                enqueue(Event::Escape);
                return;
            }
            if IN_CALL.get() && event.r#type()==NSEventType::LeftMouseDown {
                let p=event.locationInWindow();
                let size=self.frame().size;
                if p.x<size.width-56. && p.y>size.height-46. {
                    self.performWindowDragWithEvent(event);
                    enqueue(Event::Moved);
                    return;
                }
            }
            unsafe {let _:()=msg_send![super(self),sendEvent:event];}
        }
    }
);

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind=MainThreadOnly]
    #[name="DroidQuickLauncher"]
    struct Launcher;
    unsafe impl NSObjectProtocol for Launcher {}
    unsafe impl NSControlTextEditingDelegate for Launcher {
        #[unsafe(method(controlTextDidChange:))]
        fn edit(&self,_:&NSNotification){enqueue(Event::Edit);}
    }
    unsafe impl NSTextFieldDelegate for Launcher {}
    unsafe impl NSApplicationDelegate for Launcher {
        #[unsafe(method(applicationDidFinishLaunching:))]
        fn launch(&self,_:&NSNotification){
            menu(self);
            let mut composer=Composer::new(self);
            composer.show();
            APP.set(Some(composer));
            let timer=unsafe {NSTimer::scheduledTimerWithTimeInterval_target_selector_userInfo_repeats(1./60.,self,sel!(tick:),None,true)};
            TIMER.set(Some(timer));
        }
        #[unsafe(method(applicationShouldHandleReopen:hasVisibleWindows:))]
        fn reopen(&self,_:&NSApplication,_:bool)->bool{enqueue(Event::Reopen);false}
        #[unsafe(method(applicationDidBecomeActive:))]
        fn active(&self,_:&NSNotification){enqueue(Event::Show);}
        #[unsafe(method(applicationDidResignActive:))]
        fn blur(&self,_:&NSNotification){enqueue(Event::Blur);}
    }
    impl Launcher {
        #[unsafe(method(tick:))]
        fn tick(&self,timer:&NSTimer){
            let quit=APP.with(|cell|{
                let Ok(mut slot)=cell.try_borrow_mut() else{return false};
                let Some(app)=slot.as_mut() else{return false};
                if app.tick(){return true;}
                // The Dock helper can stay hidden all day. Wake on the next
                // AppKit event instead of polling an idle composer at 60 Hz.
                if app.return_from.is_none() && (!app.window.isVisible() || app.progress==1.) && EVENTS.with_borrow(VecDeque::is_empty) {
                    if app.busy(){timer.setFireDate(&NSDate::dateWithTimeIntervalSinceNow(0.05));}
                    else{timer.setFireDate(&NSDate::distantFuture());}
                }
                false
            });
            if quit{NSApplication::sharedApplication(self.mtm()).terminate(None);}
        }
        #[unsafe(method(submit:))]
        fn submit(&self,_:&NSControl){enqueue(Event::Send);}
        #[unsafe(method(phone:))]
        fn phone(&self,_:&NSButton){enqueue(Event::Phone);}
        #[unsafe(method(removeImage:))]
        fn remove(&self,sender:&NSButton){enqueue(Event::Remove(sender.tag() as usize));}
        #[unsafe(method(pasteIntoDraft:))]
        fn paste(&self,_:&NSMenuItem){enqueue(Event::Paste);}
    }
);

pub fn run() {
    let mtm = MainThreadMarker::new().expect("AppKit starts on main");
    let app = NSApplication::sharedApplication(mtm);
    let delegate: Retained<Launcher> = unsafe { msg_send![Launcher::alloc(mtm), init] };
    app.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
    app.run();
}

fn menu(target: &Launcher) {
    let mtm = target.mtm();
    let bar = NSMenu::new(mtm);
    let section = |title: &str| {
        let item = NSMenuItem::new(mtm);
        let sub = NSMenu::new(mtm);
        sub.setTitle(&NSString::from_str(title));
        item.setSubmenu(Some(&sub));
        bar.addItem(&item);
        sub
    };
    unsafe {
        section("Droid Quick Send").addItemWithTitle_action_keyEquivalent(
            ns_string!("Quit Droid Quick Send"),
            Some(sel!(terminate:)),
            ns_string!("q"),
        );
        let edit = section("Edit");
        for (title, key, action) in [
            ("Undo", "z", sel!(undo:)),
            ("Redo", "Z", sel!(redo:)),
            ("Cut", "x", sel!(cut:)),
            ("Copy", "c", sel!(copy:)),
            ("Paste", "v", sel!(pasteIntoDraft:)),
            ("Select All", "a", sel!(selectAll:)),
        ] {
            let item = edit.addItemWithTitle_action_keyEquivalent(
                &NSString::from_str(title),
                Some(action),
                &NSString::from_str(key),
            );
            if key == "v" {
                item.setTarget(Some(target));
            }
        }
    }
    NSApplication::sharedApplication(mtm).setMainMenu(Some(&bar));
}

fn rect(x: f64, y: f64, w: f64, h: f64) -> NSRect {
    NSRect::new(NSPoint::new(x, y), NSSize::new(w, h))
}
fn button(target: &Launcher, label: &str, action: Sel) -> Retained<NSButton> {
    let title = NSString::from_str(label);
    let button = unsafe {
        NSButton::buttonWithTitle_target_action(&title, Some(target), Some(action), target.mtm())
    };
    button.setBordered(false);
    button.setContentTintColor(Some(&NSColor::systemOrangeColor()));
    button.setAccessibilityLabel(Some(&title));
    button.setToolTip(Some(&title));
    button
}

// Keep the original bytes for upload. AppKit pasteboards can supply only
// TIFF for screenshots, so encode those as PNG before validating their size.
struct Pasted {
    data: delivery::Image,
    preview: Retained<NSImage>,
}
fn image() -> Result<Option<Pasted>, String> {
    let board = NSPasteboard::generalPasteboard();
    let error = "Couldn’t read that image.";
    for kind in [
        "public.png",
        "public.jpeg",
        "com.compuserve.gif",
        "org.webmproject.webp",
        "public.tiff",
    ] {
        let Some(mut data) = board.dataForType(&NSString::from_str(kind)) else {
            continue;
        };
        if kind == "public.tiff" {
            let rep =
                NSBitmapImageRep::initWithData(NSBitmapImageRep::alloc(), &data).ok_or(error)?;
            data = unsafe {
                rep.representationUsingType_properties(
                    NSBitmapImageFileType::PNG,
                    &NSDictionary::new(),
                )
            }
            .ok_or(error)?;
        }
        if data.length() > delivery::MAX_BYTES {
            return Err("Each image must be 25 MB or smaller.".into());
        }
        let preview = NSImage::initWithData(NSImage::alloc(), &data).ok_or(error)?;
        if !preview.isValid() {
            return Err(error.into());
        }
        return Ok(Some(Pasted {
            data: data.to_vec().into(),
            preview,
        }));
    }
    Ok(None)
}

struct Attachment {
    data: delivery::Image,
    icon: Retained<NSImageView>,
    remove: Retained<NSButton>,
}

struct Composer {
    target: Retained<Launcher>,
    host: Host,
    window: Retained<QuickWindow>,
    plate: Retained<NSView>,
    rotor: Retained<NSImageView>,
    text: Retained<NSTextField>,
    send: Retained<NSButton>,
    phone: Retained<NSButton>,
    status: Retained<NSTextField>,
    images: Vec<Attachment>,
    error: Option<String>,
    pending: Option<(bool, Instant)>,
    sending: Option<JoinHandle<Result<(), String>>>,
    call: Option<Call>,
    call_started: Instant,
    call_height: f64,
    ended: Option<(String, Instant)>,
    sent: Option<Instant>,
    dock: NSPoint,
    landing: NSPoint,
    motion: Instant,
    return_from: Option<f64>,
    progress: f64,
    quitting: bool,
}

impl Composer {
    fn new(target: &Launcher) -> Self {
        let mtm = target.mtm();
        let frame = rect(0., 0., 340., 44.);
        let this = QuickWindow::alloc(mtm).set_ivars(());
        let window: Retained<QuickWindow> = unsafe {
            msg_send![super(this),initWithContentRect:frame,styleMask:NSWindowStyleMask::Borderless,backing:NSBackingStoreType::Buffered,defer:false]
        };
        unsafe {
            window.setReleasedWhenClosed(false);
        }
        window.setTitle(ns_string!("Droid Quick Send"));
        window.setLevel(NSStatusWindowLevel);
        window.setCollectionBehavior(
            NSWindowCollectionBehavior::CanJoinAllSpaces
                | NSWindowCollectionBehavior::FullScreenAuxiliary
                | NSWindowCollectionBehavior::CanJoinAllApplications,
        );
        window.setAnimationBehavior(NSWindowAnimationBehavior::None);
        window.setOpaque(false);
        window.setHasShadow(true);
        window.setBackgroundColor(Some(&NSColor::clearColor()));
        window.setAppearance(
            NSAppearance::appearanceNamed(unsafe { NSAppearanceNameDarkAqua }).as_deref(),
        );
        let plate = NSView::initWithFrame(NSView::alloc(mtm), frame);
        plate.setWantsLayer(true);
        if let Some(layer) = plate.layer() {
            layer.setBackgroundColor(Some(
                &NSColor::colorWithSRGBRed_green_blue_alpha(0.105, 0.105, 0.105, 0.98).CGColor(),
            ));
            layer.setCornerRadius(22.);
            layer.setMasksToBounds(true);
            layer.setBorderColor(Some(&NSColor::systemOrangeColor().CGColor()));
            layer.setBorderWidth(1.5);
        }
        window.setContentView(Some(&plate));
        let rotor = NSImageView::initWithFrame(NSImageView::alloc(mtm), rect(6., 6., 32., 32.));
        rotor.setImage(NSImage::imageNamed(ns_string!("Rotor")).as_deref());
        rotor.setImageScaling(NSImageScaling::ScaleProportionallyUpOrDown);
        plate.addSubview(&rotor);
        let text = NSTextField::textFieldWithString(ns_string!(""), mtm);
        text.setPlaceholderString(Some(ns_string!("Message Orchestrator")));
        text.setFont(Some(&NSFont::systemFontOfSize(16.)));
        text.setBordered(false);
        text.setDrawsBackground(false);
        text.setFocusRingType(NSFocusRingType::None);
        unsafe {
            text.setDelegate(Some(ProtocolObject::from_ref(target)));
            text.setTarget(Some(target));
            text.setAction(Some(sel!(submit:)));
        }
        plate.addSubview(&text);
        let send = button(target, "↵ Send", sel!(submit:));
        send.setAccessibilityLabel(Some(ns_string!("Send message")));
        plate.addSubview(&send);
        let phone = button(target, "Call Orchestrator", sel!(phone:));
        phone.setImagePosition(NSCellImagePosition::ImageOnly);
        plate.addSubview(&phone);
        let status = NSTextField::wrappingLabelWithString(ns_string!(""), mtm);
        status.setTextColor(Some(&NSColor::systemOrangeColor()));
        plate.addSubview(&status);
        Self {
            target: target.retain(),
            host: Host::new(),
            window,
            plate,
            rotor,
            text,
            send,
            phone,
            status,
            images: vec![],
            error: None,
            pending: None,
            sending: None,
            call: None,
            call_started: Instant::now(),
            call_height: 136.,
            ended: None,
            sent: None,
            dock: NSPoint::new(0., 0.),
            landing: NSPoint::new(0., 0.),
            motion: Instant::now(),
            return_from: None,
            progress: 0.,
            quitting: false,
        }
    }

    fn app(&self) -> Retained<NSApplication> {
        NSApplication::sharedApplication(self.window.mtm())
    }
    fn calling(&self) -> bool {
        self.call.is_some() || matches!(self.pending, Some((true, _))) || self.ended.is_some()
    }
    fn busy(&self) -> bool {
        self.pending.is_some() || self.sending.is_some() || self.calling() || self.sent.is_some()
    }
    fn focus(&self) {
        if let Some(call) = &self.call {
            if call.ready {
                self.window.makeFirstResponder(Some(&call.web));
            }
        } else if !self.busy() {
            self.window.makeFirstResponder(Some(&self.text));
        }
    }

    fn show(&mut self) {
        if self.quitting {
            return;
        }
        let mouse = NSEvent::mouseLocation();
        let mtm = self.window.mtm();
        let Some(screen) = NSScreen::screens(mtm)
            .iter()
            .find(|s| {
                let f = s.frame();
                mouse.x >= f.origin.x
                    && mouse.x < f.origin.x + f.size.width
                    && mouse.y >= f.origin.y
                    && mouse.y < f.origin.y + f.size.height
            })
            .or_else(|| NSScreen::mainScreen(mtm))
        else {
            return;
        };
        let area = screen.visibleFrame();
        let center = area.origin.x + area.size.width / 2.;
        self.dock = if mouse.y <= area.origin.y + 12.
            || mouse.x <= area.origin.x + 12.
            || mouse.x >= area.origin.x + area.size.width - 12.
        {
            mouse
        } else {
            NSPoint::new(
                center,
                screen.frame().origin.y + ((area.origin.y - screen.frame().origin.y) / 2.).max(20.),
            )
        };
        self.landing = NSPoint::new(center - 148., area.origin.y + area.size.height - 38.);
        self.motion = Instant::now();
        self.return_from = None;
        self.progress = if NSWorkspace::sharedWorkspace().accessibilityDisplayShouldReduceMotion() {
            1.
        } else {
            0.
        };
        unsafe {
            self.app()
                .setApplicationIconImage(NSImage::imageNamed(ns_string!("Lifted")).as_deref());
        }
        self.layout();
        self.window.makeKeyAndOrderFront(None);
        self.app().activate();
        self.focus();
    }

    fn dismiss(&mut self, quit: bool) {
        self.quitting |= quit;
        if self.return_from.is_none() {
            self.return_from = Some(self.progress);
            self.motion = Instant::now();
        }
    }
    fn animate(&mut self) -> bool {
        let elapsed = self.motion.elapsed().as_secs_f64();
        if let Some(from) = self.return_from {
            let t = (elapsed / 0.235).min(1.);
            self.progress = from * (1. - t * t * (3. - 2. * t)).max(0.).powf(1.4);
            if t >= 1.
                || !self.window.isVisible()
                || NSWorkspace::sharedWorkspace().accessibilityDisplayShouldReduceMotion()
            {
                self.return_from = None;
                self.window.orderOut(None);
                unsafe {
                    self.app().setApplicationIconImage(None);
                }
                return self.quitting;
            }
            self.layout();
        } else if self.window.isVisible() && self.progress != 1. {
            self.progress = if elapsed >= 0.5 {
                1.
            } else {
                1. - (-14. * elapsed).exp() * ((8. * elapsed).cos() + 1.75 * (8. * elapsed).sin())
            };
            self.layout();
        }
        false
    }

    fn layout(&self) {
        let calling = self.calling();
        let ready = self.call.as_ref().is_some_and(|c| c.ready);
        IN_CALL.set(ready);
        let sent = self.sent.is_some();
        let ended = self.ended.is_some();
        let composing = !calling && !sent;
        let rows = self.images.len().div_ceil(5) as f64;
        let draft_height = 44. + rows * 58. + if self.error.is_some() { 66. } else { 0. };
        let (w, h) = if sent {
            (128., 44.)
        } else if ended {
            (340., 44.)
        } else if calling {
            (420., self.call_height)
        } else {
            (340., draft_height)
        };
        let t = self.progress;
        let expansion = ((t - 0.6) * 2.5).clamp(0., 1.);
        let width = 44. + (w - 44.) * expansion;
        let height = 44. + (h - 44.) * expansion;
        let x = self.dock.x + (self.landing.x - self.dock.x) * t;
        let y = self.dock.y + (self.landing.y - self.dock.y) * t * (0.65 + 0.35 * t);
        self.window
            .setFrame_display(rect(x - 22., y + 22. - height, width, height), true);
        let show = expansion >= 1.;
        if let Some(layer) = self.plate.layer() {
            let color = if sent {
                NSColor::systemGreenColor()
            } else {
                NSColor::systemOrangeColor()
            };
            layer.setBorderColor(Some(&color.CGColor()));
        }
        self.rotor.setHidden(ready);
        self.rotor.setFrameCenterRotation(0.);
        self.rotor.setFrame(rect(6., height - 38., 32., 32.));
        self.rotor.setFrameCenterRotation(-135. * t);
        // Let fast typists start while the Dock animation is still running.
        self.text.setHidden(!composing);
        self.text.setAlphaValue(expansion);
        self.text.setEnabled(!self.busy());
        let can_send =
            !self.text.stringValue().to_string().trim().is_empty() || !self.images.is_empty();
        self.text.setFrame(rect(
            44.,
            h - 33.,
            if self.busy() {
                196.
            } else if can_send {
                182.
            } else {
                245.
            },
            22.,
        ));
        self.send
            .setHidden(!show || !composing || !can_send || self.busy());
        self.send.setFrame(rect(230., h - 37., 64., 30.));
        self.phone
            .setHidden(!show || sent || ended || ready || (self.busy() && !calling));
        let label = if calling {
            ns_string!("End call")
        } else {
            ns_string!("Call Orchestrator")
        };
        let symbol = if calling {
            ns_string!("phone.down.fill")
        } else {
            ns_string!("phone.fill")
        };
        self.phone.setImage(
            NSImage::imageWithSystemSymbolName_accessibilityDescription(symbol, Some(label))
                .as_deref(),
        );
        self.phone.setToolTip(Some(label));
        self.phone.setAccessibilityLabel(Some(label));
        self.phone.setFrame(rect(w - 41., h - 38., 34., 32.));
        for (i, image) in self.images.iter().enumerate() {
            let x = 32. + (i % 5) as f64 * 58.;
            let y = h - 98. - (i / 5) as f64 * 58.;
            image.icon.setFrame(rect(x, y, 48., 48.));
            image.icon.setHidden(!show || !composing);
            image.remove.setFrame(rect(x + 34., y + 34., 18., 18.));
            image.remove.setHidden(!show || !composing || self.busy());
            image.remove.setTag(i as isize);
            image
                .remove
                .setAccessibilityLabel(Some(&NSString::from_str(&format!(
                    "Remove image {}",
                    i + 1
                ))));
        }
        if let Some(call) = &self.call {
            call.web.setFrame(rect(0., 0., w, h));
        }
        let status = if sent {
            "✓ Sent"
        } else if let Some((ended, _)) = &self.ended {
            ended
        } else if calling {
            "Orchestrator · Connecting…"
        } else if self.busy() {
            "Sending…"
        } else {
            self.error.as_deref().unwrap_or("")
        };
        let inline = sent || calling;
        self.status.setHidden(!show || ready || status.is_empty());
        self.status.setStringValue(&NSString::from_str(status));
        let color = if sent {
            NSColor::systemGreenColor()
        } else {
            NSColor::systemOrangeColor()
        };
        self.status.setTextColor(Some(&color));
        self.status.setFrame(if inline {
            rect(46., h - 32., w - 62., 22.)
        } else if self.busy() {
            rect(w - 92., h - 32., 86., 22.)
        } else {
            rect(32., 8., 280., 54.)
        });
    }

    fn paste(&mut self) {
        if !self.window.isKeyWindow() {
            return;
        }
        if !self.busy() {
            match image() {
                Ok(Some(Pasted { data, preview })) => {
                    if self.images.len() >= delivery::MAX_IMAGES {
                        self.error = Some("Send up to 10 images at a time.".into());
                    } else {
                        let icon = NSImageView::imageViewWithImage(&preview, self.window.mtm());
                        icon.setImageScaling(NSImageScaling::ScaleProportionallyUpOrDown);
                        let remove = button(&self.target, "✕", sel!(removeImage:));
                        self.plate.addSubview(&icon);
                        self.plate.addSubview(&remove);
                        self.images.push(Attachment { data, icon, remove });
                        self.error = None;
                    }
                    self.layout();
                    return;
                }
                Err(error) => {
                    self.error = Some(error);
                    self.layout();
                    return;
                }
                Ok(None) => {}
            }
        }
        if !self.busy() || self.call.is_some() {
            unsafe {
                self.app().sendAction_to_from(sel!(paste:), None, None);
            }
        }
    }

    fn begin(&mut self, phone: bool) {
        if self.busy() || self.return_from.is_some() {
            return;
        }
        if !phone && self.text.stringValue().to_string().trim().is_empty() && self.images.is_empty()
        {
            return;
        }
        self.error = None;
        self.call_height = 136.;
        if let Some(port) = self.host.endpoint() {
            self.connect(phone, port);
        } else if self.host.wake() {
            self.pending = Some((phone, Instant::now()));
        } else {
            self.error = Some(UNAVAILABLE.into());
        }
        self.layout();
    }

    fn connect(&mut self, phone: bool, port: u16) {
        self.pending = None;
        if phone {
            let call = Call::new(self.window.mtm(), port, rect(0., 0., 420., 136.));
            self.plate.addSubview(&call.web);
            self.call = Some(call);
            self.call_started = Instant::now();
        } else {
            let text = self.text.stringValue().to_string();
            let images = self
                .images
                .iter()
                .map(|i| i.data.clone())
                .collect::<Vec<_>>();
            self.sending = Some(thread::spawn(move || delivery::send(port, &text, &images)));
        }
    }

    fn finish_call(&mut self, duration: String, error: Option<String>) {
        self.pending = None;
        self.call = None;
        let (label, delay) = if error.is_none() {
            (format!("Call ended · {duration}"), 1050)
        } else {
            ("Call ended".into(), 260)
        };
        self.error = error;
        self.ended = Some((label, Instant::now() + Duration::from_millis(delay)));
        self.layout();
    }

    fn event(&mut self, event: Event) {
        match event {
            Event::Show if !self.window.isVisible() => self.show(),
            Event::Reopen if self.calling() => self.window.makeKeyAndOrderFront(None),
            Event::Reopen if !self.window.isVisible() || self.return_from.is_some() => self.show(),
            Event::Reopen if self.motion.elapsed() > Duration::from_millis(500) => {
                self.dismiss(false)
            }
            Event::Blur if !self.calling() && self.window.isVisible() => self.dismiss(false),
            Event::Escape => {
                if let Some(call) = &self.call {
                    call.fold();
                } else if !self.busy() {
                    self.dismiss(true);
                }
            }
            Event::Send => self.begin(false),
            Event::Phone if self.calling() => self.finish_call("0:00".into(), None),
            Event::Phone => self.begin(true),
            Event::Remove(index) if !self.busy() && index < self.images.len() => {
                let item = self.images.remove(index);
                item.icon.removeFromSuperview();
                item.remove.removeFromSuperview();
                self.error = None;
                self.layout();
                self.focus();
            }
            Event::Moved => {
                let frame = self.window.frame();
                self.landing = NSPoint::new(
                    frame.origin.x + 22.,
                    frame.origin.y + frame.size.height - 22.,
                );
            }
            Event::Paste => self.paste(),
            Event::Edit if !self.busy() => {
                self.error = None;
                self.layout();
            }
            _ => {}
        }
    }

    fn tick(&mut self) -> bool {
        while let Some(event) = EVENTS.with_borrow_mut(VecDeque::pop_front) {
            self.event(event);
        }
        if let Some((phone, since)) = self.pending {
            if let Some(port) = self.host.endpoint() {
                self.connect(phone, port);
                self.layout();
            } else if since.elapsed() >= Duration::from_secs(15) {
                self.pending = None;
                self.error = Some(UNAVAILABLE.into());
                self.layout();
                self.focus();
            }
        }
        if self.sending.as_ref().is_some_and(JoinHandle::is_finished) {
            match self.sending.take().unwrap().join().unwrap_or_else(|_| {
                Err("Delivery not confirmed. Check Mission Control before retrying.".into())
            }) {
                Ok(()) => self.sent = Some(Instant::now()),
                Err(error) => self.error = Some(error),
            }
            self.layout();
            self.focus();
        }
        if self
            .sent
            .is_some_and(|t| t.elapsed() >= Duration::from_millis(900))
            && !self.quitting
        {
            self.dismiss(true);
        }
        while let Some(signal) = self.call.as_ref().and_then(Call::next) {
            match signal {
                Signal::Ready => {
                    if let Some(call) = &mut self.call {
                        call.ready = true;
                        call.web.setAlphaValue(1.);
                    }
                    self.focus();
                }
                Signal::Resize(h) => self.call_height = f64::from(h),
                Signal::Open(url) => {
                    if let Some(url) = NSURL::URLWithString(&NSString::from_str(&url)) {
                        NSWorkspace::sharedWorkspace().openURL(&url);
                    }
                }
                Signal::End(duration, error) => self.finish_call(duration, error),
            }
            self.layout();
        }
        if self.call.as_ref().is_some_and(|c| !c.ready)
            && self.call_started.elapsed() > Duration::from_secs(15)
        {
            self.finish_call(
                "0:00".into(),
                Some("The office didn’t open the call. Try again.".into()),
            );
        }
        if self
            .ended
            .as_ref()
            .is_some_and(|(_, until)| *until <= Instant::now())
        {
            self.ended = None;
            self.layout();
            self.focus();
        }
        self.animate()
    }
}
