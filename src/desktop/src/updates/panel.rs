use super::Action;
use objc2::{DefinedClass, MainThreadOnly, define_class, msg_send, rc::Retained, sel};
use objc2_app_kit::{
    NSBackingStoreType, NSButton, NSFont, NSPanel, NSProgressIndicator, NSTextField,
    NSWindowStyleMask,
};
use objc2_foundation::{MainThreadMarker, NSObject, NSPoint, NSRect, NSSize, NSString, ns_string};
use serde_json::Value;
use std::cell::Cell;

define_class!(
    // SAFETY: a main-thread-only NSObject with a matching NSButton action.
    #[unsafe(super = NSObject)]
    #[thread_kind = MainThreadOnly]
    #[ivars = Cell<Option<Action>>]
    struct UpdateTarget;

    impl UpdateTarget {
        #[unsafe(method(updateAction:))]
        fn click(&self, sender: &NSButton) {
            self.ivars().set(Some(match sender.tag() {
                1 => Action::Install,
                2 => Action::Retry,
                3 => Action::Later,
                _ => Action::Close,
            }));
        }
    }
);

pub(super) struct Panel {
    window: Retained<NSPanel>,
    target: Retained<UpdateTarget>,
    title: Retained<NSTextField>,
    detail: Retained<NSTextField>,
    progress: Retained<NSProgressIndicator>,
    primary: Retained<NSButton>,
    secondary: Retained<NSButton>,
    last: Value,
}

impl Panel {
    pub(super) fn new() -> Self {
        let mtm = MainThreadMarker::new().unwrap();
        let frame = |x, y, w, h| NSRect::new(NSPoint::new(x, y), NSSize::new(w, h));
        let window = NSPanel::initWithContentRect_styleMask_backing_defer(
            NSPanel::alloc(mtm),
            frame(0., 0., 460., 205.),
            NSWindowStyleMask::Titled,
            NSBackingStoreType::Buffered,
            false,
        );
        window.setTitle(ns_string!("Software Update"));
        window.setHidesOnDeactivate(false);
        let view = window.contentView().unwrap();
        let title = NSTextField::labelWithString(ns_string!(""), mtm);
        title.setFrame(frame(22., 159., 416., 24.));
        title.setFont(Some(&NSFont::boldSystemFontOfSize(15.)));
        let detail = NSTextField::wrappingLabelWithString(ns_string!(""), mtm);
        detail.setFrame(frame(22., 75., 416., 80.));
        let progress = NSProgressIndicator::initWithFrame(
            NSProgressIndicator::alloc(mtm),
            frame(22., 58., 416., 12.),
        );
        progress.setMaxValue(1.);
        let this = UpdateTarget::alloc(mtm).set_ivars(Cell::new(None));
        // SAFETY: standard NSObject initialization, target retained by the panel.
        let target: Retained<UpdateTarget> = unsafe { msg_send![super(this), init] };
        let button = |x, w, key| {
            // SAFETY: updateAction: accepts NSButton senders and returns void.
            let button = unsafe {
                NSButton::buttonWithTitle_target_action(
                    ns_string!(""),
                    Some(&target),
                    Some(sel!(updateAction:)),
                    mtm,
                )
            };
            button.setFrame(frame(x, 12., w, 34.));
            button.setKeyEquivalent(key);
            button
        };
        let primary = button(268., 175., ns_string!("\r"));
        let secondary = button(162., 105., ns_string!("\x1b"));
        // SAFETY: all views are main-thread objects owned by this panel.
        unsafe {
            window.setReleasedWhenClosed(false);
            view.addSubview(&title);
            view.addSubview(&detail);
            view.addSubview(&progress);
            view.addSubview(&primary);
            view.addSubview(&secondary);
        }
        window.center();
        window.makeKeyAndOrderFront(None);
        Self {
            window,
            target,
            title,
            detail,
            progress,
            primary,
            secondary,
            last: Value::Null,
        }
    }

    pub(super) fn focus(&self) {
        self.window.makeKeyAndOrderFront(None);
    }

    pub(super) fn take_action(&self, state: &Value) -> Option<Action> {
        self.target.ivars().take().filter(|_| {
            self.last["phase"] == state["phase"] && self.last["version"] == state["version"]
        })
    }

    pub(super) fn render(&mut self, state: &Value) {
        if &self.last == state {
            return;
        }
        self.last = state.clone();
        self.title.setStringValue(&NSString::from_str(
            state["title"].as_str().unwrap_or_default(),
        ));
        self.detail.setStringValue(&NSString::from_str(
            state["detail"].as_str().unwrap_or_default(),
        ));
        let busy = state["busy"] == true;
        self.progress.setHidden(!busy);
        self.progress.setIndeterminate(state["progress"].is_null());
        // SAFETY: nil sender is supported by NSProgressIndicator.
        unsafe {
            if busy && state["progress"].is_null() {
                self.progress.startAnimation(None);
            } else {
                self.progress.stopAnimation(None);
            }
        }
        if let Some(value) = state["progress"].as_f64() {
            self.progress.setDoubleValue(value);
        }
        let (primary, secondary) = match state["phase"].as_str().unwrap_or_default() {
            "checking" | "downloading" => (None, Some(("Cancel", 0))),
            "available" => (Some(("Install and Restart", 1)), Some(("Later", 3))),
            "error" => (Some(("Try Again", 2)), Some(("Close", 0))),
            "preparing" | "restarting" => (None, None),
            _ => (Some(("OK", 0)), None),
        };
        for (button, choice) in [(&self.primary, primary), (&self.secondary, secondary)] {
            button.setHidden(choice.is_none());
            if let Some((label, tag)) = choice {
                button.setTitle(&NSString::from_str(label));
                button.setTag(tag);
            }
        }
    }
}

impl Drop for Panel {
    fn drop(&mut self) {
        self.window.close();
    }
}
