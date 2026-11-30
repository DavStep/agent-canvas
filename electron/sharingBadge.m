// The window's title bar while macOS shares it (macOS 26), built by scripts/build-electron.ts into
// dist-electron/sharingBadge.node and loaded by electron/sharingBadge.ts.
//
// When an app captures one of our windows, AppKit puts a purple "shared window" badge (its own
// small child window, NSLocalWindowSharingWindow) over the traffic lights, and lays the title bar
// out again at its default size. Two things then go wrong under Electron's frame:
// - AppKit's second copy of the badge inside the title bar (NSWindowSharingSessionRecipientIndicator)
//   is left with an empty frame and draws, unclipped, below and left of the purple one. On a
//   plain AppKit window it sits exactly under the purple badge and never shows. It is kept hidden.
// - The traffic lights go back to AppKit's default place (above our 44 px bar) when sharing starts
//   and ends, and the purple badge is centred on that default. `watch` tells the main process each
//   time, which puts the buttons back (BrowserWindow.setWindowButtonPosition) and then calls
//   `align` to centre the badge on them.
// The class names are AppKit's private ones; on a system without them nothing is changed.
#import <AppKit/AppKit.h>
#import <objc/runtime.h>

// Node-API is a stable C ABI: the few calls used here are declared as in node_api.h.
typedef struct napi_env__ *napi_env;
typedef struct napi_value__ *napi_value;
typedef struct napi_callback_info__ *napi_callback_info;
typedef struct napi_threadsafe_function__ *napi_threadsafe_function;
typedef int napi_status;
typedef napi_value (*napi_callback)(napi_env, napi_callback_info);
typedef void (*napi_finalize)(napi_env, void *, void *);
typedef void (*napi_threadsafe_function_call_js)(napi_env, napi_value, void *, void *);
extern napi_status napi_create_function(napi_env, const char *, size_t, napi_callback, void *, napi_value *);
extern napi_status napi_set_named_property(napi_env, napi_value, const char *, napi_value);
extern napi_status napi_get_cb_info(napi_env, napi_callback_info, size_t *, napi_value *, napi_value *, void **);
extern napi_status napi_get_buffer_info(napi_env, napi_value, void **, size_t *);
extern napi_status napi_create_string_utf8(napi_env, const char *, size_t, napi_value *);
extern napi_status napi_create_threadsafe_function(napi_env, napi_value, napi_value, napi_value, size_t, size_t,
  void *, napi_finalize, void *, napi_threadsafe_function_call_js, napi_threadsafe_function *);
extern napi_status napi_call_threadsafe_function(napi_threadsafe_function, void *, int /* napi_tsfn_nonblocking */);
extern napi_status napi_unref_threadsafe_function(napi_env, napi_threadsafe_function);
#define NAPI_AUTO_LENGTH SIZE_MAX

static napi_threadsafe_function changed;

/** Tells the main process once AppKit has finished this round of title bar layout, and again a
    moment later: the badge window and the button layout do not always arrive together. */
static void notifyChanged(void) {
  if (!changed) return;
  dispatch_async(dispatch_get_main_queue(), ^{ napi_call_threadsafe_function(changed, NULL, 0); });
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.25 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
    napi_call_threadsafe_function(changed, NULL, 0);
  });
}

static void (*indicatorSuperSetHidden)(id, SEL, BOOL);
static void (*indicatorSuperDidMove)(id, SEL);
static void indicatorSetHidden(id self, SEL _cmd, BOOL hidden) { indicatorSuperSetHidden(self, _cmd, YES); }
/** Added to a title bar when sharing starts, taken out when it ends. */
static void indicatorDidMove(id self, SEL _cmd) {
  indicatorSuperDidMove(self, _cmd);
  indicatorSuperSetHidden(self, @selector(setHidden:), YES);
  notifyChanged();
}

static void install(void) {
  Class indicator = NSClassFromString(@"NSWindowSharingSessionRecipientIndicator");
  if (!indicator) return;
  Class base = class_getSuperclass(indicator);
  indicatorSuperSetHidden = (void (*)(id, SEL, BOOL))class_getMethodImplementation(base, @selector(setHidden:));
  indicatorSuperDidMove = (void (*)(id, SEL))class_getMethodImplementation(base, @selector(viewDidMoveToWindow));
  if (!indicatorSuperSetHidden || !indicatorSuperDidMove) return;
  // Overrides on this class alone: NSView itself is untouched.
  class_replaceMethod(indicator, @selector(setHidden:), (IMP)indicatorSetHidden, "v@:c");
  class_replaceMethod(indicator, @selector(viewDidMoveToWindow), (IMP)indicatorDidMove, "v@:");
}

/** watch(onChange): calls onChange after macOS starts or stops sharing one of the app's windows. */
static napi_value watch(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value fn = NULL, name = NULL;
  if (napi_get_cb_info(env, info, &argc, &fn, NULL, NULL) != 0 || argc < 1) return NULL;
  if (changed) return NULL;
  napi_create_string_utf8(env, "sharingBadge", NAPI_AUTO_LENGTH, &name);
  if (napi_create_threadsafe_function(env, fn, NULL, name, 0, 1, NULL, NULL, NULL, NULL, &changed) != 0) { changed = NULL; return NULL; }
  // It never keeps the app running on its own.
  napi_unref_threadsafe_function(env, changed);
  return NULL;
}

/** align(handle): centres the sharing badge of the window whose getNativeWindowHandle() this is
    on its close button, where the traffic lights are now. Nothing happens when it is not shared. */
static napi_value align(napi_env env, napi_callback_info info) {
  size_t argc = 1, length = 0;
  napi_value buffer = NULL;
  void *data = NULL;
  if (napi_get_cb_info(env, info, &argc, &buffer, NULL, NULL) != 0 || argc < 1) return NULL;
  if (napi_get_buffer_info(env, buffer, &data, &length) != 0 || length < sizeof(void *)) return NULL;
  NSView *view = (__bridge NSView *)(*(void **)data);
  NSWindow *window = view.window;
  Class badgeClass = NSClassFromString(@"NSLocalWindowSharingWindow");
  NSButton *close = [window standardWindowButton:NSWindowCloseButton];
  if (!window || !badgeClass || !close.superview) return NULL;
  NSRect lights = [window convertRectToScreen:[close convertRect:close.bounds toView:nil]];
  for (NSWindow *child in window.childWindows) {
    if (![child isKindOfClass:badgeClass]) continue;
    NSRect frame = child.frame;
    CGFloat y = round(NSMidY(lights) - NSHeight(frame) / 2);
    if (fabs(frame.origin.y - y) >= 0.5) [child setFrameOrigin:NSMakePoint(frame.origin.x, y)];
  }
  return NULL;
}

__attribute__((visibility("default"))) napi_value napi_register_module_v1(napi_env env, napi_value exports) {
  install();
  napi_value fn;
  if (napi_create_function(env, "watch", NAPI_AUTO_LENGTH, watch, NULL, &fn) == 0) napi_set_named_property(env, exports, "watch", fn);
  if (napi_create_function(env, "align", NAPI_AUTO_LENGTH, align, NULL, &fn) == 0) napi_set_named_property(env, exports, "align", fn);
  return exports;
}
