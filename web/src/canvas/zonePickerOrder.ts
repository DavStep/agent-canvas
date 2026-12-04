// Picker preferences use stable zone IDs. Layout.zones keeps its own spatial ordering.
export const pickerOrderKey = 'agent-canvas:zone-picker-order';

export function readPickerOrder(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(pickerOrderKey) ?? '[]');
    return Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === 'string' && id.length > 0))] : [];
  } catch { return []; }
}

/** Refill only the visible slots. Hidden or temporarily absent projects keep their places. */
export function mergePickerOrder(saved: string[], current: string[], moved: string[]): string[] {
  const visible = new Set(moved);
  const all = new Set([...saved, ...current]);
  let i = 0;
  return [...all].map(id => visible.has(id) ? moved[i++]! : id);
}
