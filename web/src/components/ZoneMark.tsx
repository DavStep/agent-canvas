import type { ZoneLayout } from '../../../shared/types.ts';
import type { ZoneIcon } from '../../../shared/zoneAppearance.ts';

export const hueToken = (index: number): string =>
  index >= 0 && index <= 5 ? `--chart-${index + 1}` : '--chart-quiet';

export function zoneHue(zone: Pick<ZoneLayout, 'color' | 'hueIndex'>): string {
  return zone.color ?? `var(${hueToken(zone.hueIndex)})`;
}

/** Each zone icon as a 5 × 5 dot plate (the owner's pick, option A in mockups/artstyle-full.html
    S / 14), read from the line icons it replaces; '#' is lit. Every dot is drawn, the unlit ones
    faint in the zone's hue, so the mark reads as one plate whatever is lit (docs/motion.md,
    "Micrographics"). */
export const ZONE_DOTS: Record<ZoneIcon, readonly string[]> = {
  square: ['.....', '.###.', '.###.', '.###.', '.....'],
  folder: ['##...', '#####', '#...#', '#...#', '#####'],
  code: ['.....', '.#.#.', '#...#', '.#.#.', '.....'],
  terminal: ['.....', '#....', '.#...', '#.###', '.....'],
  layers: ['..#..', '.###.', '.....', '#####', '.....'],
  gamepad: ['.....', '.###.', '#####', '##.##', '#...#'],
  star: ['..#..', '#####', '.###.', '.#.#.', '#...#'],
  bolt: ['..##.', '.##..', '#####', '..##.', '.##..'],
};

const PITCH = 3;
const R = 1.25;

export function ZoneMark({ icon = 'square' }: { icon?: ZoneIcon }) {
  return <svg className="zone-mark" data-icon={icon} viewBox="0 0 15 15" aria-hidden="true">
    {ZONE_DOTS[icon].flatMap((row, y) => [...row].map((c, x) =>
      <circle key={y * 5 + x} cx={x * PITCH + PITCH / 2} cy={y * PITCH + PITCH / 2} r={R} className={c === '#' ? 'on' : undefined} />))}
  </svg>;
}
