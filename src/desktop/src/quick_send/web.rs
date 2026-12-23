//! The call panel has its own ephemeral store. The only script channel is
//! scoped to this web view, the top frame and one exact loopback URL.
use crate::call::{self, Signal};
use block2::DynBlock;
use objc2::{
    DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send, rc::Retained,
    runtime::ProtocolObject,
};
use objc2_app_kit::NSEvent;
use objc2_foundation::{
    NSError, NSJSONSerialization, NSJSONWritingOptions, NSObject, NSObjectProtocol, NSRect,
    NSString, NSURL, NSURLRequest, ns_string,
};
use objc2_web_kit::*;
use std::{cell::RefCell, collections::VecDeque};

struct State {
    port: u16,
    events: RefCell<VecDeque<Signal>>,
}

impl State {
    fn valid(&self, url: Option<Retained<NSURL>>) -> bool {
        url.and_then(|v| v.absoluteString())
            .is_some_and(|s| s.to_string() == call::page(self.port))
    }
    fn fail(&self) {
        self.events.borrow_mut().push_back(Signal::End(
            "0:00".into(),
            Some("The call stopped unexpectedly. Try again.".into()),
        ));
    }
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind=MainThreadOnly]
    #[name = "DroidQuickCallDelegate"]
    #[ivars=State]
    struct Delegate;
    unsafe impl NSObjectProtocol for Delegate {}
    unsafe impl WKNavigationDelegate for Delegate {
        #[unsafe(method(webView:decidePolicyForNavigationAction:decisionHandler:))]
        fn decide(
            &self,
            _: &WKWebView,
            action: &WKNavigationAction,
            done: &DynBlock<dyn Fn(WKNavigationActionPolicy)>,
        ) {
            let allow = unsafe {
                action
                    .targetFrame()
                    .is_some_and(|frame| frame.isMainFrame())
                    && self.ivars().valid(action.request().URL())
            };
            done.call((if allow {
                WKNavigationActionPolicy::Allow
            } else {
                WKNavigationActionPolicy::Cancel
            },));
        }
        #[unsafe(method(webView:decidePolicyForNavigationResponse:decisionHandler:))]
        fn response(
            &self,
            _: &WKWebView,
            response: &WKNavigationResponse,
            done: &DynBlock<dyn Fn(WKNavigationResponsePolicy)>,
        ) {
            let allow = unsafe {
                response.isForMainFrame() && self.ivars().valid(response.response().URL())
            };
            done.call((if allow {
                WKNavigationResponsePolicy::Allow
            } else {
                WKNavigationResponsePolicy::Cancel
            },));
        }
        #[unsafe(method(webView:didFailProvisionalNavigation:withError:))]
        fn failed(&self, _: &WKWebView, _: Option<&WKNavigation>, _: &NSError) {
            self.ivars().fail();
        }
        #[unsafe(method(webView:didFailNavigation:withError:))]
        fn failed_after_start(&self, _: &WKWebView, _: Option<&WKNavigation>, _: &NSError) {
            self.ivars().fail();
        }
        #[unsafe(method(webViewWebContentProcessDidTerminate:))]
        fn stopped(&self, _: &WKWebView) {
            self.ivars().fail();
        }
    }
    unsafe impl WKUIDelegate for Delegate {
        // Quick Call only receives typed messages and plays synthesized audio.
        #[unsafe(method(webView:requestMediaCapturePermissionForOrigin:initiatedByFrame:type:decisionHandler:))]
        fn media(
            &self,
            _: &WKWebView,
            _: &WKSecurityOrigin,
            _: &WKFrameInfo,
            _: WKMediaCaptureType,
            done: &DynBlock<dyn Fn(WKPermissionDecision)>,
        ) {
            done.call((WKPermissionDecision::Deny,));
        }
    }
    unsafe impl WKScriptMessageHandler for Delegate {
        #[unsafe(method(userContentController:didReceiveScriptMessage:))]
        fn message(&self, _: &WKUserContentController, msg: &WKScriptMessage) {
            let state = self.ivars();
            let bytes = unsafe {
                let frame = msg.frameInfo();
                let Some(web) = msg.webView() else { return };
                if !frame.isMainFrame()
                    || !state.valid(frame.request().URL())
                    || !state.valid(web.URL())
                {
                    return;
                }
                let obj = msg.body();
                if !NSJSONSerialization::isValidJSONObject(&obj) {
                    return;
                }
                let Ok(bytes) = NSJSONSerialization::dataWithJSONObject_options_error(
                    &obj,
                    NSJSONWritingOptions::empty(),
                ) else {
                    return;
                };
                bytes
            };
            if bytes.length() <= 16_384
                && let Ok(body) = serde_json::from_slice(&bytes.to_vec())
                && let Some(signal) = call::message(state.port, &body)
            {
                let mut queue = state.events.borrow_mut();
                if queue.len() < 64 {
                    queue.push_back(signal);
                }
            }
        }
    }
);

define_class!(
    #[unsafe(super(WKWebView))]
    #[thread_kind=MainThreadOnly]
    #[name="DroidCallWebView"]
    struct CallView;
    impl CallView{
        #[unsafe(method(acceptsFirstMouse:))]
        fn first_click(&self,_:Option<&NSEvent>)->bool{true}
    }
);

pub struct Call {
    pub web: Retained<WKWebView>,
    delegate: Retained<Delegate>,
    pub ready: bool,
}

impl Call {
    pub fn new(mtm: MainThreadMarker, port: u16, frame: NSRect) -> Self {
        let this = Delegate::alloc(mtm).set_ivars(State {
            port,
            events: Default::default(),
        });
        let delegate: Retained<Delegate> = unsafe { msg_send![super(this), init] };
        let web = unsafe {
            let config = WKWebViewConfiguration::new(mtm);
            config.setWebsiteDataStore(&WKWebsiteDataStore::nonPersistentDataStore(mtm));
            config.setMediaTypesRequiringUserActionForPlayback(WKAudiovisualMediaTypes::None);
            config.userContentController().addScriptMessageHandler_name(
                ProtocolObject::from_ref(&*delegate),
                ns_string!("quickCall"),
            );
            let this = CallView::alloc(mtm).set_ivars(());
            let view: Retained<CallView> =
                msg_send![super(this),initWithFrame:frame,configuration:&*config];
            let web: Retained<WKWebView> = Retained::into_super(view);
            web.setUIDelegate(Some(ProtocolObject::from_ref(&*delegate)));
            web.setNavigationDelegate(Some(ProtocolObject::from_ref(&*delegate)));
            let url = NSURL::URLWithString(&NSString::from_str(&call::page(port))).unwrap();
            web.setAlphaValue(0.);
            web.loadRequest(&NSURLRequest::requestWithURL(&url));
            web
        };
        Self {
            web,
            delegate,
            ready: false,
        }
    }
    pub fn next(&self) -> Option<Signal> {
        self.delegate.ivars().events.borrow_mut().pop_front()
    }
    pub fn fold(&self) {
        if self.ready && self.delegate.ivars().valid(unsafe { self.web.URL() }) {
            unsafe {
                self.web.evaluateJavaScript_completionHandler(
                    ns_string!("dispatchEvent(new Event('quick-fold'))"),
                    None,
                );
            }
        }
    }
}

impl Drop for Call {
    fn drop(&mut self) {
        unsafe {
            self.web
                .configuration()
                .userContentController()
                .removeScriptMessageHandlerForName(ns_string!("quickCall"));
            self.web.setUIDelegate(None);
            self.web.setNavigationDelegate(None);
            self.web.stopLoading();
            self.web.loadHTMLString_baseURL(ns_string!(""), None);
        }
        self.web.removeFromSuperview();
    }
}
