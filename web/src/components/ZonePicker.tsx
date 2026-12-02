import { useContext, useMemo } from 'react';
import type { SessionView } from '../../../shared/types.ts';
import { ZoneFocus } from '../canvas/zoneFocus.ts';
import { Dropdown } from './Dropdown.tsx';
import { zoneHue } from './ZoneMark.tsx';

/** The breadcrumb and Sessions rail change the same board scope. Counts exclude planned cards. */
export function ZonePicker({ rail = false, sessions }: { rail?: boolean; sessions: readonly SessionView[] }) {
  const scope = useContext(ZoneFocus);
  const groups = scope?.groups;
  const options = useMemo(() => {
    const visible = new Set(sessions.map(s => s.id));
    return [
      { id: '', label: 'All zones', detail: sessions.length, icon: <span className="hues" aria-hidden="true">
        {groups?.slice(0, 4).map(({ zone }) => <i key={zone.id} style={{ background: zoneHue(zone) }} />)}
      </span> },
      ...(groups ?? []).map(({ zone, cards }) => ({
        id: zone.id, label: zone.name, detail: cards.filter(card => visible.has(card.id)).length,
        icon: <i className="dropdown-dot" aria-hidden="true" style={{ background: zoneHue(zone) }} />,
      })),
    ];
  }, [sessions, groups]);
  return <Dropdown label={rail ? 'Filter by zone' : 'Board zone'} className={rail ? 'rail-filter' : 'board-zone-picker'}
    value={scope?.current?.zone.id ?? ''} options={options} filter="Filter zones…" onChange={id => scope?.choose(id || null)} />;
}
