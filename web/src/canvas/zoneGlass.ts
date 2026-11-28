const KEY = 'agent-canvas.glass-zones';

export function readGlassZones(): boolean {
  try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
}

export function saveGlassZones(on: boolean): void {
  try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* Applies to this window until reload. */ }
}
