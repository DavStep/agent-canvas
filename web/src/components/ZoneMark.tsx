import type { ZoneLayout } from '../../../shared/types.ts';
import type { ZoneIcon } from '../../../shared/zoneAppearance.ts';

export const hueToken = (index: number): string =>
  index >= 0 && index <= 5 ? `--chart-${index + 1}` : '--chart-quiet';

export function zoneHue(zone: Pick<ZoneLayout, 'color' | 'hueIndex'>): string {
  return zone.color ?? `var(${hueToken(zone.hueIndex)})`;
}

const paths: Record<Exclude<ZoneIcon, 'square' | 'tonir'>, string> = {
  folder: 'M2 4a1 1 0 0 1 1-1h3l2 2h5a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1Z',
  code: 'm5 5-3 3 3 3m6-6 3 3-3 3M9.5 3l-3 10',
  terminal: 'M2 3h12v10H2zM4.5 6l2 2-2 2m4 0h3',
  layers: 'm8 2 6 3.5L8 9 2 5.5Zm-6 7 6 3.5L14 9M2 12l6 3 6-3',
  gamepad: 'M5 4h6c1.6 0 2.2 1.3 2.6 3l.9 3.6c.5 2.3-1.1 3.3-2.7 1.9L10 11H6l-1.8 1.5c-1.6 1.4-3.2.4-2.7-1.9L2.4 7C2.8 5.3 3.4 4 5 4Zm.2 2v3m-1.5-1.5h3M10 8h.1m1.5-1.5h.1',
  star: 'm8 1.6 1.9 4 4.4.6-3.2 3.1.8 4.4L8 11.6l-3.9 2.1.8-4.4-3.2-3.1 4.4-.6Z',
  bolt: 'M9.5 1.5 3 9h4l-.5 5.5L13 7H9Z',
  'wizard-hat': 'M3.5 10 7 3l5-1.5-3 4 3.5 4.5M3.5 10Q8 11 12.5 10L15 12.5Q8 15.5 1 12.5Z',
  gauge: 'M2.6 12a6.5 6.5 0 1 1 10.8 0H2.6ZM8 9.5l3-4M4.5 7h.1M7 5h.1',
  'linked-cards': 'M1.5 2h8v5h-8zM6.5 9.5h8V14h-8zM3 7v4.5h3.5M13 9.5V5H9.5',
  dice: 'M4 2h8q2 0 2 2v8q0 2-2 2H4q-2 0-2-2V4q0-2 2-2ZM5 5h.1M11 5h.1M8 8h.1M5 11h.1M11 11h.1',
  pot: 'M4 2h8M5 2v2c0 1.5-3 2-3 4.5q0 3 3.5 5.5h5Q14 11.5 14 8.5C14 6 11 5.5 11 4V2M2.5 8q5.5 2 11 0',
  lanes: 'M1.5 14 4.5 2M14.5 14l-3-12M8 2v1M8 6.5V8M8 11.5V14',
  anvil: 'M1 4h5V2.5h8.5V6q-5.5 3-2 6l1 1.5H4L5 12q2-2 .5-4Q2 7.5 1 4ZM6 6h8',
  castle: 'M2 2h2.5v3h2.25V2h2.5v3h2.25V2H14v5l-1 1.5V14H3V8.5L2 7ZM6.5 14v-3a1.5 1.5 0 0 1 3 0v3',
  tent: 'm6.5 1.5 8 12h-13l8-12M5 13.5l3-5 3 5',
  bottle: 'M6 1.5h4M6.5 2v3c0 1.5-2.5 1.5-2.5 4v4q0 1.5 1.5 1.5h5Q12 14.5 12 13V9c0-2.5-2.5-2.5-2.5-4V2M4 9h8',
  sailboat: 'M1.5 10.5h13l-3 3.5h-7ZM8.5 10V1.5L2.5 8h6M11.5 5 14 8h-2.5',
  mountains: 'M1 13 7 2l3.5 6 1.5-2 3 7ZM4.5 7.5 7 9l2.5-2',
  sprout: 'M8 14v-3C8 6 5 5 1.5 5 2 9 4 11 8 11ZM8 9q0-7 6.5-7Q14 8 8 9Z',
  spiral: 'M8 8c0-2 3.5-1.8 3.5.5 0 4-7.5 4.5-7.5-.5 0-6.5 10.5-6 10.5.5 0 8.5-13 8-13-.5q0-4.5 5-6.5',
};

export function ZoneMark({ icon = 'square' }: { icon?: ZoneIcon }) {
  if (icon === 'tonir') return <svg className="zone-mark" data-icon={icon} viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <g stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <ellipse cx="12" cy="5" rx="5.5" ry="1.8" />
      <path d="M7.5 6.1v1.1C4 8.7 2 12 2 16v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2c0-4-2-7.3-5.5-8.8V6.1" />
    </g>
    <path fill="currentColor" stroke="none" d="M12 18.1c-2.3 0-3.8-1.5-3.8-3.5 0-1.6 1.1-2.5 1.2-3.6.9.5 1.2 1.3 1.2 2.1.9-2.4 3.7-2.6 2.5-5 2.3.8 2.6 2.7 1.8 4.2-.6 1 .9 1.2.9 2.7 0 1.7-1.7 3.1-3.8 3.1Z" />
  </svg>;
  return <svg className="zone-mark" data-icon={icon} viewBox="0 0 16 16" aria-hidden="true">
    {icon === 'square'
      ? <rect x="3" y="3" width="10" height="10" rx="2" fill="currentColor" />
      : <path d={paths[icon]} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />}
  </svg>;
}
