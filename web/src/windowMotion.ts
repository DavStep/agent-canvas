// Capture intent before React changes focus or removes the control. Geometry is read once when
// a window starts moving. CSS owns every frame, including the reduced-motion decision.
type Origin = { control: Element | null; point?: { x: number; y: number } };

export function installWindowMotion() {
  let recent: Origin | undefined;
  let at = -Infinity;
  const origins = new WeakMap<HTMLElement, Origin>();
  const invokers = new WeakMap<HTMLElement, Element>();
  function remember(control: Element | null, point?: Origin['point']) {
    recent = { control, point };
    at = performance.now();
  }
  function press(e: MouseEvent) {
    const target = e.target instanceof Element ? e.target : null;
    const control = e.type === 'contextmenu' ? null : target?.closest('button,a,[role="button"],[tabindex]') ?? null;
    remember(control, e.detail || e.type === 'contextmenu' ? { x: e.clientX, y: e.clientY } : undefined);
  }
  function key(e: KeyboardEvent) {
    const shortcut = e.metaKey || e.ctrlKey;
    const trigger = shortcut && ({ k: 'button.jump', n: '.navrail .new-session' }[e.key.toLowerCase()]);
    remember(trigger ? document.querySelector(trigger) : document.activeElement);
  }
  function toggle(e: ToggleEvent) {
    if (!(e.target instanceof HTMLElement) || e.newState !== 'open') return;
    if (e.source) invokers.set(e.target, e.source);
    else invokers.delete(e.target);
  }
  function begin(e: AnimationEvent) {
    const el = e.target;
    if (!(el instanceof HTMLElement) || (e.animationName !== 'liquid-window-in' && e.animationName !== 'liquid-window-out')) return;
    let origin = origins.get(el);
    if (e.animationName === 'liquid-window-in') {
      const invoker = invokers.get(el);
      origin = invoker ? { control: invoker } : performance.now() - at < 1200 ? recent : undefined;
      if (origin) origins.set(el, origin);
      else origins.delete(el);
    }
    const box = el.getBoundingClientRect();
    if (!box.width || !box.height) return;
    // A reopened surface may already have a translation from the previous trip.
    const shift = getComputedStyle(el).translate.split(' ').map(parseFloat);
    const left = box.left - (shift[0] || 0), top = box.top - (shift[1] || 0);
    const button = origin?.control?.getBoundingClientRect();
    const point = button?.width && button.height && origin?.control !== document.body
      ? { x: button.left + button.width / 2, y: button.top + button.height / 2 } : origin?.point;
    const x = (point?.x ?? left + box.width / 2) - left;
    const y = (point?.y ?? top + 12) - top;
    // The rounded seed travels from the control to the nearest point inside the open window.
    const anchorX = Math.max(9, Math.min(box.width - 9, x));
    const anchorY = Math.max(9, Math.min(box.height - 9, y));
    el.style.setProperty('--drop-x', anchorX / box.width * 100 + '%');
    el.style.setProperty('--drop-y', anchorY / box.height * 100 + '%');
    el.style.setProperty('--drop-dx', x - anchorX + 'px');
    el.style.setProperty('--drop-dy', y - anchorY + 'px');
  }
  document.addEventListener('click', press, true);
  document.addEventListener('contextmenu', press, true);
  document.addEventListener('keydown', key, true);
  document.addEventListener('beforetoggle', toggle, true);
  document.addEventListener('animationstart', begin, true);
  return () => {
    document.removeEventListener('click', press, true);
    document.removeEventListener('contextmenu', press, true);
    document.removeEventListener('keydown', key, true);
    document.removeEventListener('beforetoggle', toggle, true);
    document.removeEventListener('animationstart', begin, true);
  };
}
