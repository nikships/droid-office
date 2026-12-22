#import <AppKit/AppKit.h>
#include <napi.h>

#include <memory>
#include <mutex>

// Watches macOS window occlusion (minimized, hidden, covered, or on another Space) for any Electron BrowserWindow/BaseWindow:
// Electron's own events do not report a window that is covered or on another Space. Calls `onVisible(visible: boolean)` on every NSWindowDidChangeOcclusionStateNotification.
class OcclusionWatcher : public Napi::ObjectWrap<OcclusionWatcher> {
  struct State {
    __weak NSWindow *window = nil;
    id observer = nil;
    std::mutex cbLock;
    bool open = false;
    Napi::ThreadSafeFunction callback;

    void emit(bool visible) {
      std::lock_guard<std::mutex> g(cbLock);
      if (!open) return;
      callback.NonBlockingCall([visible](Napi::Env env, Napi::Function fn) { fn.Call({Napi::Boolean::New(env, visible)}); });
    }
  };

  std::shared_ptr<State> state;
  bool closed = false;

 public:
  static Napi::Function Define(Napi::Env env) {
    return DefineClass(env, "OcclusionWatcher", {InstanceMethod("isVisible", &OcclusionWatcher::IsVisible), InstanceMethod("close", &OcclusionWatcher::CloseJS)});
  }

  OcclusionWatcher(const Napi::CallbackInfo &info) : Napi::ObjectWrap<OcclusionWatcher>(info) {
    Napi::Env env = info.Env();
    if (info.Length() < 2 || !info[0].IsBuffer() || info[0].As<Napi::Buffer<uint8_t>>().Length() < sizeof(void *) || !info[1].IsFunction()) {
      Napi::TypeError::New(env, "new OcclusionWatcher(windowHandle: Buffer, onVisible: (visible: boolean) => void)").ThrowAsJavaScriptException();
      return;
    }
    NSView *host = (__bridge NSView *)(*reinterpret_cast<void **>(info[0].As<Napi::Buffer<uint8_t>>().Data()));
    NSWindow *window = host ? host.window : nil;
    if (!window) {
      Napi::Error::New(env, "window handle has no NSWindow").ThrowAsJavaScriptException();
      return;
    }
    state = std::make_shared<State>();
    state->window = window;
    state->callback = Napi::ThreadSafeFunction::New(env, info[1].As<Napi::Function>(), "occlusion-watcher", 0, 1);
    state->callback.Unref(env);
    state->open = true;

    std::weak_ptr<State> weak = state;
    state->observer = [NSNotificationCenter.defaultCenter addObserverForName:NSWindowDidChangeOcclusionStateNotification
                                                                      object:window
                                                                       queue:nil
                                                                  usingBlock:^(NSNotification *) {
                                                                    auto s = weak.lock();
                                                                    if (!s) return;
                                                                    NSWindow *w = s->window;
                                                                    if (!w) return;
                                                                    s->emit((w.occlusionState & NSWindowOcclusionStateVisible) != 0);
                                                                  }];
  }

  ~OcclusionWatcher() override { Shutdown(); }

  void Shutdown() {
    if (closed || !state) return;
    closed = true;
    if (state->observer) {
      [NSNotificationCenter.defaultCenter removeObserver:state->observer];
      state->observer = nil;
    }
    std::lock_guard<std::mutex> g(state->cbLock);
    if (state->open) {
      state->open = false;
      state->callback.Release();
    }
  }

  Napi::Value IsVisible(const Napi::CallbackInfo &info) {
    if (!state || closed) return Napi::Boolean::New(info.Env(), true);
    NSWindow *w = state->window;
    bool visible = !w || ((w.occlusionState & NSWindowOcclusionStateVisible) != 0);
    return Napi::Boolean::New(info.Env(), visible);
  }

  Napi::Value CloseJS(const Napi::CallbackInfo &info) {
    Shutdown();
    return info.Env().Undefined();
  }
};

static Napi::Object Init(Napi::Env env, Napi::Object exports) {
  exports.Set("OcclusionWatcher", OcclusionWatcher::Define(env));
  return exports;
}
NODE_API_MODULE(occlusion, Init)
