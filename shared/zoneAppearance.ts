export const ZONE_ICONS = [
  'square', 'folder', 'code', 'terminal', 'layers', 'gamepad', 'star', 'bolt',
  'wizard-hat', 'gauge', 'linked-cards', 'dice', 'pot', 'lanes', 'anvil', 'castle',
  'tent', 'bottle', 'sailboat', 'mountains', 'sprout', 'spiral', 'tonir',
] as const;
export type ZoneIcon = typeof ZONE_ICONS[number];

export function isZoneIcon(value: unknown): value is ZoneIcon {
  return ZONE_ICONS.some((icon) => icon === value);
}

export function isZoneColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}

/** The picker and canvas search also accept the old separator and the folder slug. */
export function zoneSearchText(name: string, folder: string | null = null): string {
  const alias = name.replace(/^Tonir Studio: /, 'Tonir Studio · ');
  const text = folder ? name + ' ' + folder : name;
  return alias === name ? text : text + '\n' + alias;
}
