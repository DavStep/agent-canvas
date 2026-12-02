// A hidden WebContentsView can retain a live, animating webview guest. Freeze only
// Run guests, after short occlusions (drag, menus) have had time to clear.
interface Guest {
  isDestroyed(): boolean;
  isLoading(): boolean;
  getURL(): string;
  debugger: {
    attach(): void; isAttached(): boolean;
    sendCommand(method: string, params: Record<string, unknown>): Promise<unknown>;
  };
}
export function runGuestActivity(guest: Guest) {
  let shown = false;
  let attached = false;
  let frozen = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const resume = () => {
    clearTimeout(timer);
    if (frozen && !guest.isDestroyed() && attached && guest.debugger.isAttached()) {
      void guest.debugger.sendCommand('Page.setWebLifecycleState', { state: 'active' }).catch(() => {});
    }
    frozen = false;
  };
  const settled = () => {
    clearTimeout(timer);
    if (shown || frozen) return;
    timer = setTimeout(() => {
      if (guest.isDestroyed() || guest.isLoading() || guest.getURL() === 'about:blank') return;
      try {
        if (!guest.debugger.isAttached()) { guest.debugger.attach(); attached = true; }
        if (!attached) return;
        frozen = true;
        void guest.debugger.sendCommand('Page.setWebLifecycleState', { state: 'frozen' }).catch(() => { frozen = false; });
      } catch { /* Chromium's ordinary hidden-view throttling remains available. */ }
    }, 750);
  };
  return {
    show(visible: boolean) { shown = visible; if (visible) resume(); else settled(); },
    resume, settled, detached() { attached = false; frozen = false; }, dispose() { clearTimeout(timer); },
  };
}
