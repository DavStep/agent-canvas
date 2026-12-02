import { useContext, type CSSProperties } from 'react';
import { ZoneFocus } from '../canvas/zoneFocus.ts';
import { zoneHue, ZoneMark } from './ZoneMark.tsx';

/** Shared native picker until the shared Dropdown lands. */
export function ZonePicker({ rail = false }: { rail?: boolean }) {
  const scope = useContext(ZoneFocus);
  const zone = scope?.current?.zone;
  return <span className={rail ? 'rail-filter' : 'board-zone-picker'}>
    {rail && <span className="hues" aria-hidden="true">
      {zone ? <span style={{ '--zone-hue': zoneHue(zone) } as CSSProperties}><ZoneMark icon={zone.icon} /></span>
        : scope?.groups.slice(0, 4).map(({ zone: z }) => <i key={z.id} style={{ background: zoneHue(z) }} />)}
    </span>}
    <span className="label">{zone?.name ?? 'All zones'}</span>
    <svg className="i chev" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5l3-3" /></svg>
    <select aria-label={rail ? 'Filter by zone' : 'Board zone'} value={zone?.id ?? ''} onChange={e => scope?.choose(e.target.value || null)}>
      <option value="">All zones</option>
      {scope?.groups.map(({ zone: z }) => <option key={z.id} value={z.id}>{z.name}</option>)}
    </select>
  </span>;
}
