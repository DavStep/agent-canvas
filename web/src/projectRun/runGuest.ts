import type { RunGuestGrant } from '../../../shared/bridge.ts';

/** The blank, app-owned frame is movable without disconnecting its document.
 * Electron destroys a webview's guest on disconnectedCallback, including a React
 * portal change. Move its embedding document atomically and keep the guest inside. */
export class RunGuest {
  private shell: HTMLIFrameElement | null = null;
  private slot: HTMLElement | null = null;
  private grant: RunGuestGrant | null = null;
  private page: Electron.WebviewTag | null = null;
  private audioReady = false;
  private muted = false;
  private width = 1;
  private height = 1;
  private scale = 1;

  place(slot: HTMLElement | null) {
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
    if (!this.grant || !this.slot || this.shell) return;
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
      this.audioReady = true;
      if (this.muted) page.setAudioMuted(true);
    });
    page.setAttribute('partition', this.grant.partition);
    page.setAttribute('src', this.grant.src);
    page.style.cssText = 'display:flex;position:absolute;inset:0 auto auto 0;border:0;transform-origin:0 0';
    this.page = page;
    this.size(this.width, this.height, this.scale);
    body.append(page);
  }

  setAudioMuted(muted: boolean) {
    if (this.audioReady) this.page?.setAudioMuted(muted);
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
    this.audioReady = false;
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
