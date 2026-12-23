//! Notification callbacks can arrive off the main thread. The delegate sends
//! only an encoded worker fragment to the app, never a navigation URL.
use crate::{
    Event, send,
    tray::{Status, Watch, notification_fragment},
};
use block2::{DynBlock, RcBlock};
use objc2::{
    AnyThread, define_class, msg_send,
    rc::Retained,
    runtime::{Bool, ProtocolObject},
};
use objc2_foundation::{NSArray, NSError, NSObject, NSObjectProtocol, NSString};
use objc2_user_notifications::*;
use std::collections::HashMap;

define_class!(
    #[unsafe(super(NSObject))]
    #[name = "DroidOfficeNoticeDelegate"]
    struct Delegate;
    unsafe impl NSObjectProtocol for Delegate {}
    unsafe impl UNUserNotificationCenterDelegate for Delegate {
        #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
        fn received(
            &self,
            _: &UNUserNotificationCenter,
            r: &UNNotificationResponse,
            done: &DynBlock<dyn Fn()>,
        ) {
            // Dismissals are not requests to activate the application.
            if *r.actionIdentifier() == *unsafe { UNNotificationDefaultActionIdentifier }
                && let Some(fragment) =
                    notification_fragment(&r.notification().request().identifier().to_string())
            {
                send(Event::Open(fragment));
            }
            done.call(());
        }

        #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
        fn present(
            &self,
            _: &UNUserNotificationCenter,
            _: &UNNotification,
            done: &DynBlock<dyn Fn(UNNotificationPresentationOptions)>,
        ) {
            done.call((UNNotificationPresentationOptions::Banner
                | UNNotificationPresentationOptions::List
                | UNNotificationPresentationOptions::Sound,));
        }
    }
);

#[derive(Default)]
pub struct Notices {
    center: Option<Retained<UNUserNotificationCenter>>,
    _delegate: Option<Retained<Delegate>>,
    delivered: HashMap<String, String>,
    watch: Watch,
    overflow: bool,
}
impl Notices {
    pub fn new(enabled: bool) -> Self {
        // UNUserNotificationCenter requires an application bundle. Isolated
        // profiles must never clear the installed app's notifications.
        if !enabled {
            return Self::default();
        }
        let delegate: Retained<Delegate> = unsafe { msg_send![Delegate::alloc(), init] };
        let center = UNUserNotificationCenter::currentNotificationCenter();
        center.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        Self {
            center: Some(center),
            _delegate: Some(delegate),
            ..Self::default()
        }
    }
    pub fn authorize(&self) {
        if let Some(center) = &self.center {
            let done = RcBlock::new(|_: Bool, _: *mut NSError| {});
            center.requestAuthorizationWithOptions_completionHandler(
                UNAuthorizationOptions::Alert
                    | UNAuthorizationOptions::Sound
                    | UNAuthorizationOptions::Badge,
                &done,
            );
        }
    }
    pub fn clear(&mut self) {
        self.delivered.clear();
        self.overflow = false;
        if let Some(center) = &self.center {
            center.removeAllPendingNotificationRequests();
            center.removeAllDeliveredNotifications();
        }
    }
    pub fn reset(&mut self) {
        self.watch = Watch::default();
        self.clear();
    }
    pub fn refresh(&mut self, status: &Status, notify: bool, focused: bool) {
        let Some(center) = &self.center else { return };
        let fresh = self.watch.next(status);
        if !status.truncated() {
            self.delivered.retain(|id, hash| {
                if status.waiting.iter().any(|w| w.id == *id) {
                    return true;
                }
                withdraw(center, hash);
                false
            });
        }
        if self.overflow && !status.truncated() && status.waiting.len() <= 3 {
            withdraw(center, "overflow");
            self.overflow = false;
        }
        if !notify || focused {
            return;
        }
        for w in fresh.iter().take(3) {
            let hash = w.hash();
            if let Some(old) = self.delivered.insert(w.id.clone(), hash.clone())
                && old != hash
            {
                withdraw(center, &old);
            }
            let (title, body) = w.notice(status.floors);
            post(center, &hash, &title, &body);
        }
        if fresh.len() > 3 {
            self.overflow = true;
            let count = fresh.len() - 3;
            post(
                center,
                "overflow",
                &format!(
                    "{count} more worker{} waiting on you",
                    if count == 1 { "" } else { "s" }
                ),
                "",
            );
        }
    }
}
fn withdraw(center: &UNUserNotificationCenter, hash: &str) {
    let ids = NSArray::from_retained_slice(&[NSString::from_str(hash)]);
    center.removePendingNotificationRequestsWithIdentifiers(&ids);
    center.removeDeliveredNotificationsWithIdentifiers(&ids);
}

fn post(center: &UNUserNotificationCenter, id: &str, title: &str, body: &str) {
    let content = UNMutableNotificationContent::new();
    content.setTitle(&NSString::from_str(title));
    content.setBody(&NSString::from_str(body));
    content.setSound(Some(&UNNotificationSound::defaultSound()));
    let request = UNNotificationRequest::requestWithIdentifier_content_trigger(
        &NSString::from_str(id),
        &content,
        None,
    );
    center.addNotificationRequest_withCompletionHandler(&request, None);
}
