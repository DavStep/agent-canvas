// The kit's fixed icon set: 16px line glyphs in the text colour. The agent names one; it cannot
// draw its own.
const PATHS = {
  session: 'M3 3.5h10v7H8l-3 2.5v-2.5H3z',
  zone: 'M2.5 4.5h4l1.2 1.5h5.8v6.5h-11z',
  usage: 'M3 13V8M6.5 13V5M10 13V9.5M13.5 13V3',
  threads: 'M3 4h10M3 8h7M3 12h5',
  file: 'M4 2.5h5l3 3v8H4zM9 2.5v3h3',
  branch: 'M5 3v10M5 9c0-2 6-1 6-4M11 3.5v1.5',
  clock: 'M8 2.8a5.2 5.2 0 1 0 0 10.4A5.2 5.2 0 0 0 8 2.8zM8 5v3.2l2 1.3',
  check: 'M3.5 8.5l3 3 6-7',
  cross: 'M4.5 4.5l7 7M11.5 4.5l-7 7',
  alert: 'M8 2.5l6 11H2zM8 6.5v3M8 11.5v.2',
  info: 'M8 2.8a5.2 5.2 0 1 0 0 10.4A5.2 5.2 0 0 0 8 2.8zM8 7.2v4M8 5v.2',
  up: 'M8 13V3M4 7l4-4 4 4',
  down: 'M8 3v10M4 9l4 4 4-4',
  image: 'M2.5 3.5h11v9h-11zM2.5 10.5l3-3 3 3 2-2 3 3M10.5 6v.2',
  terminal: 'M2.5 3.5h11v9h-11zM5 6.5l2 1.5-2 1.5M8.5 10h2.5',
  list: 'M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4v.2M2.5 8v.2M2.5 12v.2',
  chart: 'M2.5 13.5h11M4 11l3-4 2.5 2 3.5-5',
  previous: 'M13 8H3m5-5L3 8l5 5',
  next: 'M3 8h10M8 3l5 5-5 5',
  copy: 'M6 6h7v7H6zM3 10V3h7',
  cards: 'M2 5h10v8H2zM5 3h9v7',
  table: 'M2.5 3.5h11v9h-11zM2.5 7h11M7 3.5v9',
  pin: 'M6 2.5h4l-.5 4 2 2H4.5l2-2zM8 8.5v5',
  close: 'M4.5 4.5l7 7M11.5 4.5l-7 7',
} as const;

export type IconName = keyof typeof PATHS;
export const ICON_NAMES = Object.keys(PATHS) as IconName[];

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  const d = PATHS[name];
  if (!d) return null;
  return (
    <svg className="wk-icon" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" fill="none"
      stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>
  );
}
