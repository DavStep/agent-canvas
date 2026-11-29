// The artifacts' small outline glyphs, on the 16 px grid and stroke of the card's icons (CardIcon.tsx).
const icons = {
  plan: 'M3 2.5h10v11H3zM5.5 5.5h5M5.5 8h5M5.5 10.5h3',
  tasks: 'm2.5 4.2 1.3 1.3L6.3 3M8.5 4.5h5M2.5 9.2l1.3 1.3L6.3 8M8.5 9.5h5M8.5 13h3.5',
  diff: 'M5 2.5v5M2.5 5h5M9 11.5h4.5M3 13.5 13 2.5',
  walkthrough: 'M2 2.5h12v11H2zM6.5 5.5v5l4-2.5z',
  comment: 'M2 2.5h12v9H7l-4 3v-3H2z',
  close: 'M4 4l8 8M12 4l-8 8',
  check: 'M3 8.5 6.5 12 13 4.5',
  folder: 'M2 4h4.5l1.5 2H14v7H2z',
  back: 'M10 3.5 5.5 8l4.5 4.5',
} as const;

export type ArtifactIconName = keyof typeof icons;

export function ArtifactIcon({ name, size = 14 }: { name: ArtifactIconName; size?: number }) {
  return <svg className="card-icon" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true"><path d={icons[name]} /></svg>;
}
