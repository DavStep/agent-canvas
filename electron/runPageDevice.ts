// This function is serialized into an isolated world in the guest. Read only document
// geometry and the viewport declaration; page text and script never cross the bridge.
export function runPageDevice(): 'phone' | 'desktop' {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport" i]')?.content ?? '';
  const portrait = [...document.querySelectorAll('canvas,video,main,#app,#root')].slice(0, 24).some(el => {
    const r = el.getBoundingClientRect();
    if (r.height < innerHeight * 0.55 || r.width < 100) return false;
    if (r.width / r.height < 0.82) return true;
    if (el instanceof HTMLCanvasElement) return el.width / el.height < 0.82;
    return el instanceof HTMLVideoElement && el.videoWidth / el.videoHeight < 0.82;
  });
  return portrait || /width\s*=\s*(device-width|[2-5]\d\d\b)/i.test(meta) ? 'phone' : 'desktop';
}
