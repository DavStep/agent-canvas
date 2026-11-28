const KEY = 'agent-canvas.glass-zones';

export function readGlassZones(): boolean {
  try { return localStorage.getItem(KEY) !== '0'; } catch { return true; }
}

export function saveGlassZones(on: boolean): void {
  try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* Applies to this window until reload. */ }
}
