use super::*;
use crate::{Event, send};
use block2::{DynBlock, RcBlock};
use objc2::{
    DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send,
    rc::Retained,
    runtime::{Bool, ProtocolObject},
};
use objc2_app_kit::*;
use objc2_foundation::{
    NSArray, NSData, NSError, NSNotification, NSObject, NSObjectProtocol, NSPoint, NSRect, NSSize,
    NSString, NSURL, NSURLRequest, NSURLResponse,
};
use objc2_web_kit::*;
use std::{
    cell::{Cell, RefCell},
    ptr,
    rc::Rc,
};

pub struct Window {
    web: Retained<WKWebView>,
    delegate: Retained<Delegate>,
}

struct State {
    window: Retained<NSWindow>,
    bounds: Cell<Bounds>,
    shown: Cell<bool>,
    closed: Cell<bool>,
    checking: Cell<bool>,
    port: Cell<u16>,
    destination: RefCell<String>,
    recovery: RefCell<Recovery>,
    occluded: Cell<Option<bool>>,
    probe: Cell<Option<(Instant, Rc<Cell<bool>>)>>,
}

fn absolute(url: Option<Retained<NSURL>>) -> String {
    url.and_then(|u| u.absoluteString())
        .map(|s| s.to_string())
        .unwrap_or_default()
}

fn coordinate_rect(rect: NSRect, primary_height: f64) -> Area {
    Area {
        x: rect.origin.x.round() as i32,
        y: (primary_height - rect.origin.y - rect.size.height).round() as i32,
        width: rect.size.width.round() as i32,
        height: rect.size.height.round() as i32,
    }
}

fn primary_height(screens: &NSArray<NSScreen>) -> f64 {
    screens.firstObject().map_or(0., |s| s.frame().size.height)
}

fn alert(
    mtm: MainThreadMarker,
    message: &str,
    detail: &NSString,
    buttons: &[&str],
) -> Retained<NSAlert> {
    let dialog = NSAlert::new(mtm);
    dialog.setMessageText(&NSString::from_str(message));
    dialog.setInformativeText(detail);
    for button in buttons {
        dialog.addButtonWithTitle(&NSString::from_str(button));
    }
    dialog
}

impl State {
    fn save(&self) {
        if !self.shown.get() || self.closed.get() || self.window.inLiveResize() {
            return;
        }
        let mut b = self.bounds.get();
        b.full_screen = self
            .window
            .styleMask()
            .contains(NSWindowStyleMask::FullScreen);
        if !b.full_screen {
            b.maximized = self.window.isZoomed();
            if !b.maximized {
                let frame = coordinate_rect(
                    self.window.frame(),
                    primary_height(&NSScreen::screens(self.window.mtm())),
                );
                b.x = Some(frame.x);
                b.y = Some(frame.y);
                b.width = frame.width;
                b.height = frame.height;
            }
        }
        if self.bounds.replace(b) != b {
            send(Event::Bounds(serde_json::json!(b)));
        }
    }

    fn dashboard(&self, web: &WKWebView) -> bool {
        self.port.get() != 0
            && route(&absolute(unsafe { web.URL() }), self.port.get(), false) == Route::Dashboard
    }

    // Whiteboard cards can show dialogs, but must never impersonate the host.
    fn dialog_source(&self, web: &WKWebView, frame: &WKFrameInfo) -> Option<&'static str> {
        if self.checking.get() || !self.dashboard(web) {
            return None;
        }
        Some(if unsafe { frame.isMainFrame() } {
            "Droid Office"
        } else {
            "Embedded web content"
        })
    }

    fn open_external(&self, url: &Url) {
        if !self.checking.get()
            && let Some(safe) = NSURL::URLWithString(&NSString::from_str(url.as_str()))
        {
            NSWorkspace::sharedWorkspace().openURL(&safe);
        }
    }

    fn request(&self, web: &WKWebView) {
        let destination = self.destination.borrow().clone();
        if let Some(url) = NSURL::URLWithString(&NSString::from_str(&destination)) {
            unsafe {
                web.loadRequest(&NSURLRequest::requestWithURL(&url));
            }
        }
    }

    fn failed(&self, web: &WKWebView, error: &NSError) {
        if self.checking.get() {
            eprintln!(
                "Startup navigation failed ({} {})",
                error.domain(),
                error.code()
            );
        }
        // Navigation cancelled by WebKit or by the policy delegate.
        if self.closed.get() || self.port.get() == 0 || matches!(error.code(), -999 | 102) {
            return;
        }
        if !self.recovery.borrow_mut().failed(Instant::now()) && !self.checking.get() {
            let dialog = alert(
                web.mtm(),
                "The office couldn’t load",
                &error.localizedDescription(),
                &["Retry", "Close to Menu Bar"],
            );
            if dialog.runModal() == NSAlertFirstButtonReturn {
                self.recovery.borrow_mut().loaded();
                self.request(web);
            } else {
                self.window.close();
            }
        }
    }

    fn reload(&self, web: &WKWebView, force: bool) {
        self.recovery.borrow_mut().loaded();
        self.probe.take();
        if self.dashboard(web) {
            unsafe {
                if force {
                    web.reloadFromOrigin();
                } else {
                    web.reload();
                }
            }
        } else if self.port.get() != 0 {
            self.request(web);
        }
    }

    // WebKit has a termination delegate but no public "hung" callback. Probe
    // only a visible, settled document, never when background timers throttle.
    fn check_response(&self, web: &WKWebView) {
        let now = Instant::now();
        if let Some((started, done)) = self.probe.take() {
            if started.elapsed() < Duration::from_secs(5) {
                self.probe.set(Some((started, done)));
                return;
            }
            if !done.get() {
                if started.elapsed() < Duration::from_secs(30) {
                    self.probe.set(Some((started, done)));
                } else if alert(
                    web.mtm(),
                    "The office window is not responding",
                    &NSString::new(),
                    &["Wait", "Reload"],
                )
                .runModal()
                    != NSAlertFirstButtonReturn
                {
                    self.reload(web, true);
                }
                return;
            }
        }
        let done = Rc::new(Cell::new(false));
        self.probe.set(Some((now, done.clone())));
        let completion =
            RcBlock::new(move |_: *mut objc2::runtime::AnyObject, _: *mut NSError| done.set(true));
        unsafe {
            web.evaluateJavaScript_completionHandler(&NSString::from_str("0"), Some(&completion));
        }
    }
}

// The web page cannot call into the app. Only fixed scripts run in its world.
// Combine native visibility (including minimization) with AppKit occlusion.
const VISIBILITY: &str = r#"(() => {
  const key = Symbol.for('droid-office.companion-visibility');
  let state = window[key];
  if (!state) {
    const hidden = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden').get;
    const visibility = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState').get;
    state = window[key] = {covered: false};
    Object.defineProperties(document, {
      hidden: {configurable:true, get: () => state.covered || hidden.call(document)},
      visibilityState: {configurable:true, get: () => state.covered ? 'hidden' : visibility.call(document)}
    });
  }
  const previous = document.hidden;
  state.covered = COVERED;
  if (previous !== document.hidden) document.dispatchEvent(new Event('visibilitychange'));
})()"#;

fn run(web: &WKWebView, script: &str) {
    unsafe {
        web.evaluateJavaScript_completionHandler(&NSString::from_str(script), None);
    }
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = State]
    #[name = "DroidOfficeWindowDelegate"]
    struct Delegate;

    unsafe impl NSObjectProtocol for Delegate {}
    unsafe impl NSWindowDelegate for Delegate {
        #[unsafe(method(windowWillClose:))]
        fn window_will_close(&self, _: &NSNotification) {
            self.ivars().save();
            self.ivars().closed.set(true);
            send(Event::Closed);
        }
        #[unsafe(method(windowDidBecomeKey:))]
        fn became_key(&self, _: &NSNotification) {
            send(Event::Focused);
        }
    }

    unsafe impl WKNavigationDelegate for Delegate {
        #[unsafe(method(webView:decidePolicyForNavigationAction:decisionHandler:))]
        fn decide(
            &self,
            web: &WKWebView,
            action: &WKNavigationAction,
            done: &DynBlock<dyn Fn(WKNavigationActionPolicy)>,
        ) {
            let target = unsafe { action.targetFrame() };
            let url = absolute(unsafe { action.request() }.URL());
            let port = self.ivars().port.get();
            // Keep sandboxed whiteboard iframes in the browser's normal frame policy.
            let allow = if target.as_ref().is_some_and(|f| unsafe { !f.isMainFrame() }) {
                if !self.ivars().checking.get()
                    && self.ivars().dashboard(web)
                    && unsafe { action.shouldPerformDownload() }
                {
                    done.call((WKNavigationActionPolicy::Download,));
                    return;
                }
                true
            } else if port == 0 {
                target.is_some() && url == "about:blank"
            } else {
                match route(&url, port, target.is_none()) {
                    Route::Dashboard => true,
                    Route::Browser(u) => {
                        if target.is_none()
                            || unsafe { action.navigationType() } == WKNavigationType::LinkActivated
                        {
                            self.ivars().open_external(&u);
                        }
                        false
                    }
                    Route::Deny => false,
                }
            };
            if !allow && self.ivars().checking.get() {
                eprintln!("Startup navigation rejected by destination policy");
            }
            done.call((if allow {
                WKNavigationActionPolicy::Allow
            } else {
                WKNavigationActionPolicy::Cancel
            },));
        }

        #[unsafe(method(webView:navigationAction:didBecomeDownload:))]
        fn download(&self, _: &WKWebView, _: &WKNavigationAction, item: &WKDownload) {
            unsafe {
                item.setDelegate(Some(ProtocolObject::from_ref(self)));
            }
        }

        #[unsafe(method(webView:decidePolicyForNavigationResponse:decisionHandler:))]
        fn response(
            &self,
            _: &WKWebView,
            response: &WKNavigationResponse,
            done: &DynBlock<dyn Fn(WKNavigationResponsePolicy)>,
        ) {
            let url = absolute(unsafe { response.response() }.URL());
            let port = self.ivars().port.get();
            let allow = unsafe { !response.isForMainFrame() }
                || route(&url, port, false) == Route::Dashboard
                || (port == 0 && url == "about:blank");
            if self.ivars().checking.get() && unsafe { response.isForMainFrame() } {
                let status = unsafe { response.response() }
                    .downcast_ref::<objc2_foundation::NSHTTPURLResponse>()
                    .map(|r| r.statusCode());
                eprintln!("Startup main frame HTTP {status:?}, allowed={allow}");
            }
            done.call((if allow {
                WKNavigationResponsePolicy::Allow
            } else {
                WKNavigationResponsePolicy::Cancel
            },));
        }

        #[unsafe(method(webView:didFinishNavigation:))]
        fn loaded(&self, web: &WKWebView, _: Option<&WKNavigation>) {
            let state = self.ivars();
            state.recovery.borrow_mut().loaded();
            state.occluded.set(None);
            state.probe.take();
            unsafe {
                web.setPageZoom(1.);
            }
        }

        #[unsafe(method(webView:didFailProvisionalNavigation:withError:))]
        fn failed_start(&self, web: &WKWebView, _: Option<&WKNavigation>, error: &NSError) {
            self.ivars().failed(web, error);
        }

        #[unsafe(method(webView:didFailNavigation:withError:))]
        fn failed(&self, web: &WKWebView, _: Option<&WKNavigation>, error: &NSError) {
            self.ivars().failed(web, error);
        }

        #[unsafe(method(webViewWebContentProcessDidTerminate:))]
        fn crashed(&self, web: &WKWebView) {
            let state = self.ivars();
            if state.checking.get() {
                eprintln!("Startup WebKit content process terminated");
                return;
            }
            if state.closed.get() || state.port.get() == 0 {
                return;
            }
            send(Event::RendererError(
                "WebKit content process terminated".into(),
            ));
            if state.recovery.borrow_mut().repeated_crash(Instant::now()) {
                let dialog = alert(
                    self.mtm(),
                    "The office window keeps crashing",
                    &NSString::from_str("The office server is still running."),
                    &["Reload", "Quit"],
                );
                if dialog.runModal() != NSAlertFirstButtonReturn {
                    send(Event::Quit);
                    return;
                }
                state.recovery.take();
            }
            state.reload(web, false);
        }
    }

    unsafe impl WKDownloadDelegate for Delegate {
        #[unsafe(method(download:decideDestinationUsingResponse:suggestedFilename:completionHandler:))]
        fn destination(
            &self,
            item: &WKDownload,
            _: &NSURLResponse,
            name: &NSString,
            done: &DynBlock<dyn Fn(*mut NSURL)>,
        ) {
            if !self.ivars().closed.get() && unsafe { item.isUserInitiated() } {
                let panel = NSSavePanel::savePanel(self.mtm());
                panel.setMessage(Some(&NSString::from_str(
                    "Save a download from embedded web content",
                )));
                panel.setNameFieldStringValue(&NSString::from_str(&suggested_name(
                    &name.to_string(),
                )));
                panel.setExtensionHidden(false);
                if panel.runModal() == NSModalResponseOK
                    && let Some(url) = panel.URL()
                    && url.isFileURL()
                {
                    // WebKit requires a new file. Never remove or overwrite an existing one.
                    if url.checkResourceIsReachableAndReturnError().is_err() {
                        done.call((Retained::as_ptr(&url).cast_mut(),));
                        return;
                    }
                    alert(
                        self.mtm(),
                        "This file already exists",
                        &NSString::from_str("Choose a different name to save the download."),
                        &["OK"],
                    )
                    .runModal();
                }
            }
            done.call((ptr::null_mut(),));
        }

        #[unsafe(method(download:didFailWithError:resumeData:))]
        fn download_failed(&self, _: &WKDownload, error: &NSError, _: Option<&NSData>) {
            if !self.ivars().closed.get() && error.code() != -999 {
                alert(
                    self.mtm(),
                    "Download failed",
                    &error.localizedDescription(),
                    &["OK"],
                )
                .runModal();
            }
        }
    }

    unsafe impl WKUIDelegate for Delegate {
        // Some window.open requests go directly to the UI delegate. Never
        // supply another web view, even when the destination is the office.
        #[unsafe(method_id(webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:))]
        fn popup(
            &self,
            _: &WKWebView,
            _: &WKWebViewConfiguration,
            action: &WKNavigationAction,
            _: &WKWindowFeatures,
        ) -> Option<Retained<WKWebView>> {
            let url = absolute(unsafe { action.request() }.URL());
            if let Route::Browser(u) = route(&url, self.ivars().port.get(), true) {
                self.ivars().open_external(&u);
            }
            None
        }

        #[unsafe(method(webView:runJavaScriptAlertPanelWithMessage:initiatedByFrame:completionHandler:))]
        fn js_alert(
            &self,
            web: &WKWebView,
            text: &NSString,
            frame: &WKFrameInfo,
            done: &DynBlock<dyn Fn()>,
        ) {
            if let Some(source) = self.ivars().dialog_source(web, frame) {
                alert(self.mtm(), source, text, &["OK"]).runModal();
            }
            done.call(());
        }

        #[unsafe(method(webView:runJavaScriptConfirmPanelWithMessage:initiatedByFrame:completionHandler:))]
        fn js_confirm(
            &self,
            web: &WKWebView,
            text: &NSString,
            frame: &WKFrameInfo,
            done: &DynBlock<dyn Fn(Bool)>,
        ) {
            let ok = self
                .ivars()
                .dialog_source(web, frame)
                .is_some_and(|source| {
                    alert(self.mtm(), source, text, &["OK", "Cancel"]).runModal()
                        == NSAlertFirstButtonReturn
                });
            done.call((Bool::new(ok),));
        }

        #[unsafe(method(webView:runJavaScriptTextInputPanelWithPrompt:defaultText:initiatedByFrame:completionHandler:))]
        fn js_prompt(
            &self,
            web: &WKWebView,
            text: &NSString,
            default: Option<&NSString>,
            frame: &WKFrameInfo,
            done: &DynBlock<dyn Fn(*mut NSString)>,
        ) {
            if let Some(source) = self.ivars().dialog_source(web, frame) {
                let dialog = alert(self.mtm(), source, text, &["OK", "Cancel"]);
                let input = NSTextField::textFieldWithString(
                    default.unwrap_or(&NSString::new()),
                    self.mtm(),
                );
                input.setFrameSize(NSSize::new(300., 24.));
                dialog.setAccessoryView(Some(&input));
                dialog.window().setInitialFirstResponder(Some(&input));
                if dialog.runModal() == NSAlertFirstButtonReturn {
                    done.call((Retained::as_ptr(&input.stringValue()).cast_mut(),));
                    return;
                }
            }
            done.call((ptr::null_mut(),));
        }

        #[unsafe(method(webView:requestMediaCapturePermissionForOrigin:initiatedByFrame:type:decisionHandler:))]
        fn media(
            &self,
            _: &WKWebView,
            _: &WKSecurityOrigin,
            _: &WKFrameInfo,
            _: WKMediaCaptureType,
            done: &DynBlock<dyn Fn(WKPermissionDecision)>,
        ) {
            // Calls use typed input and spoken output. No page or embedded
            // card requires permission to record the camera or microphone.
            done.call((WKPermissionDecision::Deny,));
        }

        #[unsafe(method(webView:runOpenPanelWithParameters:initiatedByFrame:completionHandler:))]
        fn files(
            &self,
            web: &WKWebView,
            params: &WKOpenPanelParameters,
            frame: &WKFrameInfo,
            done: &DynBlock<dyn Fn(*mut NSArray<NSURL>)>,
        ) {
            if let Some(source) = self.ivars().dialog_source(web, frame) {
                let panel = NSOpenPanel::openPanel(self.mtm());
                panel.setMessage(Some(&NSString::from_str(&format!("Share with {source}"))));
                let folders = unsafe { params.allowsDirectories() };
                panel.setCanChooseDirectories(folders);
                panel.setCanChooseFiles(!folders);
                panel.setAllowsMultipleSelection(unsafe { params.allowsMultipleSelection() });
                if panel.runModal() == NSModalResponseOK {
                    done.call((Retained::as_ptr(&panel.URLs()).cast_mut(),));
                    return;
                }
            }
            done.call((ptr::null_mut(),));
        }
    }
);

impl Window {
    /// Without a port, test only the bundled startup page. A live smoke
    /// test must be visible: the dashboard suspends paint in hidden documents.
    pub fn startup_check(mtm: MainThreadMarker, port: Option<u16>) -> Result<(), String> {
        use objc2_foundation::{NSDate, NSDefaultRunLoopMode};
        // Startup checks drive the run loop manually and never enter NSApplication.run().
        let app = NSApplication::sharedApplication(mtm);
        if port.is_some() {
            app.setActivationPolicy(NSApplicationActivationPolicy::Regular);
        }
        app.finishLaunching();
        let window = Self::new(mtm, None, true);
        let state = window.delegate.ivars();
        state.checking.set(true);
        if let Some(port) = port {
            app.activate();
            window.show();
            state.window.orderFrontRegardless();
            // Collect error categories and source positions only. A failed page may
            // contain credentials or private office data in URLs and error text.
            unsafe {
                let probe = WKUserScript::initWithSource_injectionTime_forMainFrameOnly(
                    WKUserScript::alloc(mtm),
                    &NSString::from_str(
                        r#"(() => {
                        const info = window.__officeSmoke = { assetErrors: 0, rejections: 0, line: 0, column: 0 };
                        addEventListener('error', e => {
                            if (e.target?.tagName === 'SCRIPT') info.assetErrors++;
                            if (e.lineno && !info.line) {
                                info.line = e.lineno;
                                info.column = e.colno;
                            }
                        }, true);
                        addEventListener('unhandledrejection', () => info.rejections++);
                    })()"#,
                    ),
                    WKUserScriptInjectionTime::AtDocumentStart,
                    true,
                );
                window
                    .web
                    .configuration()
                    .userContentController()
                    .addUserScript(&probe);
            }
            window.load(port, "");
        } else {
            window.message("Starting Droid Office…", "");
        }
        let ready = Rc::new(Cell::new(false));
        let pending = Rc::new(Cell::new(false));
        let diagnostics = Rc::new(RefCell::new("No dashboard probe completed".to_owned()));
        let completion = {
            let diagnostics = diagnostics.clone();
            let ready = ready.clone();
            let pending = pending.clone();
            RcBlock::new(
                move |value: *mut objc2::runtime::AnyObject, error: *mut NSError| {
                    // WebKit owns the nullable JavaScript result for this callback.
                    if let Some(error) = unsafe { error.as_ref() } {
                        diagnostics.replace(format!(
                            "Probe failed ({} {})",
                            error.domain(),
                            error.code()
                        ));
                    } else if let Some(status) =
                        unsafe { value.as_ref() }.and_then(|v| v.downcast_ref::<NSString>())
                        && status.len() <= 1024
                    {
                        let status = status.to_string();
                        if status == "up" {
                            ready.set(true);
                        } else {
                            diagnostics.replace(smoke_diagnostics(&status));
                        }
                    }
                    pending.set(false);
                },
            )
        };
        let script = NSString::from_str(
            r#"(() => {
            if (document.querySelector('.dash-link[data-state=up]')) return 'up';
            const link = document.querySelector('.dash-link');
            return JSON.stringify({
                ...window.__officeSmoke,
                hidden: document.hidden,
                nativeHidden: Object.getOwnPropertyDescriptor(Document.prototype, 'hidden').get.call(document),
                mounted: !!link,
                painted: !!link?.dataset.state,
                disconnected: link?.dataset.state === 'down',
                hello: performance.getEntriesByType('resource').filter(e => new URL(e.name).pathname === '/api/mobile/hello').length
            });
        })()"#,
        );
        let started = Instant::now();
        let timeout = Duration::from_secs(if port.is_some() { 30 } else { 15 });
        while started.elapsed() < timeout && !state.closed.get() {
            // NSRunLoop alone misses queued AppKit events, including visibility
            // changes that resume dashboard painting. Dispatch like NSApplication.run.
            let slice = Instant::now();
            let deadline = NSDate::dateWithTimeIntervalSinceNow(0.1);
            while let Some(event) = app.nextEventMatchingMask_untilDate_inMode_dequeue(
                NSEventMask::Any,
                Some(&deadline),
                unsafe { NSDefaultRunLoopMode },
                true,
            ) {
                app.sendEvent(&event);
                if slice.elapsed() >= Duration::from_millis(100) {
                    break;
                }
            }
            app.updateWindows();
            window.tick();
            if unsafe { window.web.isLoading() } {
                continue;
            }
            if port.is_none() {
                if unsafe { window.web.title() }.is_some_and(|s| s.to_string() == "Droid Office") {
                    return Ok(());
                }
            } else if state.dashboard(&window.web) {
                if ready.get() {
                    return Ok(());
                }
                if !pending.replace(true) {
                    unsafe {
                        window
                            .web
                            .evaluateJavaScript_completionHandler(&script, Some(&completion));
                    }
                }
            }
        }
        Err(match port {
            Some(port) => {
                format!(
                    "The dashboard at localhost:{port} did not report a live connection (dashboard={}, loading={}, visible={}, covered={:?}, active={}, pending={}). {}",
                    state.dashboard(&window.web),
                    unsafe { window.web.isLoading() },
                    state.window.isVisible(),
                    state.occluded.get(),
                    app.isActive(),
                    pending.get(),
                    diagnostics.borrow()
                )
            }
            None => "WebKit did not finish loading the startup page".into(),
        })
    }

    pub fn new(mtm: MainThreadMarker, saved: Option<Value>, isolated: bool) -> Self {
        let screens = NSScreen::screens(mtm);
        let top = primary_height(&screens);
        let areas: Vec<_> = screens
            .iter()
            .map(|screen| coordinate_rect(screen.visibleFrame(), top))
            .collect();
        let bounds = restore(saved, &areas);
        let size = NSSize::new(bounds.width.into(), bounds.height.into());
        let origin = NSPoint::new(
            bounds.x.unwrap_or_default().into(),
            top - f64::from(bounds.y.unwrap_or_default()) - size.height,
        );
        // A standard title bar stays draggable without a script-to-native drag bridge.
        let window = unsafe {
            NSWindow::initWithContentRect_styleMask_backing_defer(
                NSWindow::alloc(mtm),
                NSRect::new(origin, size),
                NSWindowStyleMask::Titled
                    | NSWindowStyleMask::Closable
                    | NSWindowStyleMask::Resizable
                    | NSWindowStyleMask::Miniaturizable,
                NSBackingStoreType::Buffered,
                false,
            )
        };
        // The Rust owner releases the window after the close notification.
        unsafe {
            window.setReleasedWhenClosed(false);
        }
        let dark = NSColor::colorWithSRGBRed_green_blue_alpha(0.02, 0.02, 0.02, 1.);
        window.setBackgroundColor(Some(&dark));
        window.setTitle(&NSString::from_str("Droid Office"));
        window.setTabbingMode(NSWindowTabbingMode::Disallowed);
        window.setMinSize(NSSize::new(MIN_WIDTH.into(), MIN_HEIGHT.into()));
        window.setFrame_display(NSRect::new(origin, size), false);
        let web = unsafe {
            let config = WKWebViewConfiguration::new(mtm);
            if isolated {
                config.setWebsiteDataStore(&WKWebsiteDataStore::nonPersistentDataStore(mtm));
            }
            // Required by the whiteboard's element.requestFullscreen().
            config.preferences().setElementFullscreenEnabled(true);
            config
                .preferences()
                .setJavaScriptCanOpenWindowsAutomatically(false);
            config.setApplicationNameForUserAgent(Some(&NSString::from_str("DroidOffice/1")));
            config.setMediaTypesRequiringUserActionForPlayback(WKAudiovisualMediaTypes::None);
            let web = WKWebView::initWithFrame_configuration(
                WKWebView::alloc(mtm),
                NSRect::new(NSPoint::new(0., 0.), size),
                &config,
            );
            web.setUnderPageBackgroundColor(Some(&dark));
            web.setInspectable(true);
            web.setAllowsMagnification(false);
            web
        };
        window.setContentView(Some(&web));
        let delegate = Delegate::alloc(mtm).set_ivars(State {
            window: window.clone(),
            bounds: Cell::new(bounds),
            shown: Cell::new(false),
            closed: Cell::new(false),
            checking: Cell::new(false),
            port: Cell::new(0),
            destination: RefCell::default(),
            recovery: RefCell::default(),
            occluded: Cell::default(),
            probe: Cell::default(),
        });
        let delegate: Retained<Delegate> = unsafe { msg_send![super(delegate), init] };
        window.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        unsafe {
            web.setNavigationDelegate(Some(ProtocolObject::from_ref(&*delegate)));
            web.setUIDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        }
        Self { web, delegate }
    }

    pub fn show(&self) {
        let state = self.delegate.ivars();
        let win = &state.window;
        if win.isMiniaturized() {
            win.deminiaturize(None);
        }
        win.makeKeyAndOrderFront(None);
        if !state.shown.replace(true) {
            win.makeFirstResponder(Some(&self.web));
            let b = state.bounds.get();
            if b.full_screen {
                win.toggleFullScreen(None);
            } else if b.maximized && !win.isZoomed() {
                win.zoom(None);
            }
        }
    }

    pub fn load(&self, port: u16, hash: &str) {
        let state = self.delegate.ivars();
        let url = destination(port, hash);
        state.destination.replace(url.to_string());
        state.port.set(port);
        state.recovery.borrow_mut().loaded();
        // Preserve live calls and terminals when following a worker notification.
        // Quote the fragment as data, never interpolate the raw notification.
        if let Some(fragment) = url.fragment()
            && state.dashboard(&self.web)
            && !unsafe { self.web.isLoading() }
        {
            let quoted = serde_json::json!(fragment);
            run(&self.web, &format!("location.hash = {quoted}"));
        } else {
            state.request(&self.web);
        }
    }

    pub fn message(&self, title: &str, detail: &str) {
        let state = self.delegate.ivars();
        state.port.set(0);
        state.recovery.borrow_mut().loaded();
        let escape = |s: &str| {
            s.replace('&', "&amp;")
                .replace('<', "&lt;")
                .replace('>', "&gt;")
        };
        let content = format!(
            r#"<!doctype html><meta charset="utf-8"><title>Droid Office</title>
        <body style="margin:0;height:100vh;display:grid;place-items:center;background:#050505;color:#e8e8e8;font:15px system-ui">
        <div style="text-align:center;max-width:720px;padding:24px"><strong style="letter-spacing:.2em;color:#ef6f2e">DROID OFFICE</strong>
        <p style="font-size:20px">{}</p><pre style="white-space:pre-wrap;text-align:left;color:#aaa">{}</pre></div>"#,
            escape(title),
            escape(detail)
        );
        unsafe {
            self.web
                .loadHTMLString_baseURL(&NSString::from_str(&content), None);
        }
    }

    /// Use WebKit's isolated script world, so a card or page cannot substitute
    /// its own canvas APIs. No script messages or filesystem access are exposed.
    pub fn gpu_info(&self, result: std::sync::mpsc::Sender<String>) {
        if !self.delegate.ivars().dashboard(&self.web) {
            return;
        }
        let script = NSString::from_str(
            r#"(() => {
          const canvas = document.createElement('canvas');
          const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
          if (!gl) return 'WebGL unavailable';
          const debug = gl.getExtension('WEBGL_debug_renderer_info');
          const info = [
            'WebGL renderer: ' + gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER),
            'Vendor: ' + gl.getParameter(debug?.UNMASKED_VENDOR_WEBGL ?? gl.VENDOR),
            'GL: ' + gl.getParameter(gl.VERSION),
            'Shading language: ' + gl.getParameter(gl.SHADING_LANGUAGE_VERSION),
            'Max texture size: ' + gl.getParameter(gl.MAX_TEXTURE_SIZE),
            'Max MSAA samples: ' + (gl.MAX_SAMPLES ? gl.getParameter(gl.MAX_SAMPLES) : 'unknown'),
            'Extensions: ' + (gl.getSupportedExtensions() || []).sort().join(', ')
          ];
          gl.getExtension('WEBGL_lose_context')?.loseContext();
          return info.join('\n');
        })()"#,
        );
        let completion = RcBlock::new(
            move |value: *mut objc2::runtime::AnyObject, error: *mut NSError| {
                // WebKit owns the callback result until this block returns.
                if error.is_null()
                    && let Some(text) =
                        unsafe { value.as_ref() }.and_then(|v| v.downcast_ref::<NSString>())
                    && text.len() <= 16384
                {
                    let _ = result.send(text.to_string());
                }
            },
        );
        unsafe {
            self.web
                .evaluateJavaScript_inFrame_inContentWorld_completionHandler(
                    &script,
                    None,
                    &WKContentWorld::defaultClientWorld(self.web.mtm()),
                    Some(&completion),
                );
        }
    }

    pub fn focused(&self) -> bool {
        self.delegate.ivars().window.isKeyWindow()
    }

    pub fn close(&self) {
        self.delegate.ivars().window.close();
    }

    pub fn command(&self, name: &str) {
        let state = self.delegate.ivars();
        match name {
            "reload" | "force-reload" => state.reload(&self.web, name == "force-reload"),
            "actual-size" => unsafe {
                self.web.setPageZoom(1.);
            },
            "minimize" => state.window.miniaturize(None),
            "zoom" => state.window.zoom(None),
            "fullscreen" => state.window.toggleFullScreen(None),
            "close-pane" | "send-home" | "auto-layout" if state.dashboard(&self.web) => run(
                &self.web,
                &format!("window.dispatchEvent(new Event('droid-office:{name}'))"),
            ),
            "close-pane" => self.close(),
            _ => {}
        }
    }

    pub fn tick(&self) {
        let state = self.delegate.ivars();
        if state.closed.get() {
            return;
        }
        state.save();
        if state.recovery.borrow_mut().due(Instant::now()) {
            state.request(&self.web);
        }
        if unsafe { self.web.isLoading() } || !state.dashboard(&self.web) {
            state.probe.take();
            return;
        }
        let win = &state.window;
        // WebKit moves fullscreen elements into a separate native window.
        let visible_window = self.web.window();
        let surface = visible_window.as_deref().unwrap_or(win);
        let covered = !surface.isVisible()
            || surface.isMiniaturized()
            || !surface
                .occlusionState()
                .contains(NSWindowOcclusionState::Visible);
        if state.occluded.replace(Some(covered)) != Some(covered) {
            run(
                &self.web,
                &VISIBILITY.replace("COVERED", if covered { "true" } else { "false" }),
            );
        }
        if covered {
            state.probe.take();
        } else {
            if let Some(title) = unsafe { self.web.title() }
                && !title.is_empty()
                && title != win.title()
            {
                win.setTitle(&title);
            }
            if !state.checking.get() {
                state.check_response(&self.web);
            }
        }
    }
}

impl Drop for Window {
    fn drop(&mut self) {
        let state = self.delegate.ivars();
        state.window.setDelegate(None);
        unsafe {
            self.web.setNavigationDelegate(None);
            self.web.setUIDelegate(None);
            self.web.stopLoading();
        }
        if !state.closed.get() {
            state.window.close();
        }
    }
}
