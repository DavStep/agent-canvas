import type { RunGuestGrant } from '../../../shared/bridge.ts';
import { guestBoardWheel, RUN_WHEEL_ARM, RUN_WHEEL_DELTA, type RunWheelDelta } from '../../../shared/runWheel.ts';
import { watchBoardWheel } from '../canvas/boardWheel.ts';

/** The blank, app-owned frame is movable without disconnecting its document.
 * Electron destroys a webview's guest on disconnectedCallback, including a React
 * portal change. Move its embedding document atomically and keep the guest inside. */
export class RunGuest {
  private shell: HTMLIFrameElement | null = null;
  private slot: HTMLElement | null = null;
  private grant: RunGuestGrant | null = null;
  private page: Electron.WebviewTag | null = null;
  private gesture: number | null = null;
  private armShell?: (id: number | null) => void;
  private stopWheel?: () => void;
  private ready = false;
  private muted = false;
  private width = 1;
  private height = 1;
  private scale = 1;

  place(slot: HTMLElement | null) {
    if (slot !== this.slot) {
      this.stopWheel?.();
      this.stopWheel = undefined;
    }
    this.slot = slot;
    const shell = this.shell;
    if (shell && shell.parentNode !== slot) {
      // React is releasing a slot. Park before its containing subtree is removed.
      (slot ?? document.body).moveBefore(shell, null);
      shell.hidden = !slot;
    }
    this.attach();
  }

  open(grant: RunGuestGrant) {
    this.close();
    this.grant = grant;
    this.attach();
  }

  private attach() {
    if (!this.grant || !this.slot) return;
    if (this.shell) { this.watchWheel(); return; }
    const shell = document.createElement('iframe');
    shell.className = 'run-guest-shell';
    shell.title = 'Interactive project preview';
    this.slot.append(shell);
    this.shell = shell;
    const body = shell.contentDocument!.body;
    body.style.cssText = 'margin:0;overflow:hidden';
    // Electron registers this element in the top-level renderer's custom element
    // registry. The blank wrapper owns its layout; main authorizes the isolated guest.
    const page = document.createElement('webview');
    // The initial blank guest becomes callable at dom-ready, before the game navigates.
    page.addEventListener('dom-ready', () => {
      if (this.page !== page) return;
      this.ready = true;
      if (this.muted) page.setAudioMuted(true);
      if (this.gesture !== null) void this.sendGesture();
    });
    this.armShell = guestBoardWheel(delta => this.continueWheel(delta), shell.contentWindow!);
    page.addEventListener('ipc-message', e => {
      if (this.page === page && e.channel === RUN_WHEEL_DELTA) this.continueWheel(e.args[0]);
    });
    page.setAttribute('partition', this.grant.partition);
    page.setAttribute('src', this.grant.src);
    page.style.cssText = 'display:flex;position:absolute;inset:0 auto auto 0;border:0;transform-origin:0 0';
    this.page = page;
    this.size(this.width, this.height, this.scale);
    body.append(page);
    this.watchWheel();
  }

  private continueWheel(delta?: RunWheelDelta) {
    if (this.gesture === null || !delta || delta.id !== this.gesture || !Number.isFinite(delta.dx) || !Number.isFinite(delta.dy) ||
        ![0, 1, 2].includes(delta.mode) || typeof delta.shift !== 'boolean') return;
    this.slot?.closest('.workspace')?.dispatchEvent(new WheelEvent('wheel', {
      cancelable: true, deltaX: delta.dx, deltaY: delta.dy, deltaMode: delta.mode, shiftKey: delta.shift,
    }));
  }

  private watchWheel() {
    if (this.stopWheel || !this.page || !this.slot) return;
    this.stopWheel = watchBoardWheel(this.slot, gesture => {
      if (gesture === this.gesture) return;
      this.gesture = gesture;
      this.slot?.toggleAttribute('data-board-wheel', gesture !== null);
      this.armShell?.(gesture);
      void this.sendGesture();
    });
  }

  private async sendGesture() {
    if (!this.ready) return;
    try { await this.page?.send(RUN_WHEEL_ARM, this.gesture); } catch { /* Guest detached during navigation. */ }
  }

  setAudioMuted(muted: boolean) {
    if (this.ready) this.page?.setAudioMuted(muted);
    this.muted = muted;
  }

  size(width: number, height: number, scale: number) {
    this.width = width;
    this.height = height;
    this.scale = scale;
    if (this.page) Object.assign(this.page.style, { width: width + 'px', height: height + 'px', transform: 'scale(' + scale + ')' });
  }

  close() {
    this.grant = null;
    this.ready = false;
    this.stopWheel?.();
    this.stopWheel = undefined;
    this.armShell = undefined;
    this.page = null;
    this.shell?.remove();
    this.shell = null;
  }
}

/** Intersection and zoom change guest activity, never its position. Input, clipping,
 * transforms, overlays and the live pixels all follow the renderer compositor. */
export function watchRunVisibility(frame: HTMLElement, changed: (visible: boolean) => void) {
  const board = frame.closest<HTMLElement>('.board');
  let intersects = false;
  let last: boolean | undefined;
  const update = () => {
    const transform = board?.style.transform;
    const distant = !!transform && new DOMMatrixReadOnly(transform).a < 0.38;
    frame.toggleAttribute('data-zoom-paused', distant);
    const visible = intersects && !distant && !document.hidden && !board?.inert;
    if (visible !== last) { last = visible; changed(visible); }
  };
  const observer = new IntersectionObserver(([entry]) => { intersects = !!entry?.isIntersecting; update(); });
  observer.observe(frame);
  const camera = new MutationObserver(update);
  if (board) camera.observe(board, { attributes: true, attributeFilter: ['style', 'inert'] });
  document.addEventListener('visibilitychange', update);
  return () => { observer.disconnect(); camera.disconnect(); document.removeEventListener('visibilitychange', update); };
}
