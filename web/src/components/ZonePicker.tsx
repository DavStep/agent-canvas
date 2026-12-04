import { useContext, useMemo } from 'react';
import type { SessionView } from '../../../shared/types.ts';
import { ZoneFocus } from '../canvas/zoneFocus.ts';
import { Dropdown } from './Dropdown.tsx';
import { useZoneRowOrder } from './useZoneRowOrder.ts';
import { ZoneMark, zoneHue } from './ZoneMark.tsx';

/** The breadcrumb and Sessions rail change the same board scope. Counts exclude planned cards. */
export function ZonePicker({ rail = false, sessions }: { rail?: boolean; sessions: readonly SessionView[] }) {
  const scope = useContext(ZoneFocus);
  const groups = scope?.pickerGroups;
  const options = useMemo(() => {
    const visible = new Set(sessions.map(s => s.id));
    return [
      {
        id: '', label: 'All zones', detail: sessions.length, style: { color: 'var(--foreground)', fontWeight: 700 },
        icon: <svg className="zone-mark" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3 3h11M3 8h11M3 13h11" fill="none" stroke="currentColor"
            strokeWidth="2.4" strokeLinecap="round" strokeDasharray="0 5" />
        </svg>,
      },
      ...(groups ?? []).map(({ zone, cards }) => ({
        id: zone.id, label: zone.name, detail: cards.filter(card => visible.has(card.id)).length,
        icon: <ZoneMark icon={zone.icon} />, style: { color: zoneHue(zone), fontWeight: 700 },
      })),
    ];
  }, [sessions, groups]);
  const order = useZoneRowOrder(scope?.orderVisible);
  return <><Dropdown label={rail ? 'Filter by zone' : 'Board zone'} className={rail ? 'rail-filter' : 'board-zone-picker'}
    value={scope?.current?.zone.id ?? ''} options={options} filter="Filter zones…" onChange={id => scope?.choose(id || null)}
    optionInteractions={option => option.id ? order.props : undefined} />
    <span className="sr-only" role="status">{order.announcement}</span></>;
}
