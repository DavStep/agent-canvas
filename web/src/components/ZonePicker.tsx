import { zoneSearchText } from '../../../shared/zoneAppearance.ts';
import { useContext, useEffect, useMemo, useState, type SyntheticEvent } from 'react';
import type { SessionView } from '../../../shared/types.ts';
import { ZoneFocus } from '../canvas/zoneFocus.ts';
import { ZoneMenu } from './ZoneMenu.tsx';
import { Dropdown } from './Dropdown.tsx';
import { useZoneRowOrder } from './useZoneRowOrder.ts';
import { WorkingCount, sessionWords, workingWords } from './WorkingCount.tsx';
import { ZoneMark, zoneHue } from './ZoneMark.tsx';

/** The breadcrumb and Sessions rail change the same board scope. Counts exclude planned cards. */
export function ZonePicker({ rail = false, sessions }: { rail?: boolean; sessions: readonly SessionView[] }) {
  const scope = useContext(ZoneFocus);
  const groups = scope?.pickerGroups;
  const activity = scope?.activity;
  const options = useMemo(() => {
    const visible = new Set(sessions.map(s => s.id));
    const counts = (name: string, working: number, total: number) => ({
      detail: total, mark: <WorkingCount n={working} className="option-working" />,
      ariaLabel: `${name}${workingWords(working)}, ${sessionWords(total)}`,
    });
    return [
      {
        id: '', label: 'All zones', ...counts('All zones', activity?.working.length ?? 0, sessions.length), style: { color: 'var(--foreground)', fontWeight: 700 },
        icon: <svg className="zone-mark" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3 3h11M3 8h11M3 13h11" fill="none" stroke="currentColor"
            strokeWidth="2.4" strokeLinecap="round" strokeDasharray="0 5" />
        </svg>,
      },
      ...(groups ?? []).map(({ zone, cards }) => ({
        id: zone.id, label: zone.name, search: zoneSearchText(zone.name, zone.folder),
        ...counts(zone.name, activity?.byZone.get(zone.id)?.length ?? 0, cards.filter(card => visible.has(card.id)).length),
        icon: <ZoneMark icon={zone.icon} />, style: { color: zoneHue(zone), fontWeight: 700 },
      })),
    ];
  }, [sessions, groups, activity]);
  const order = useZoneRowOrder(scope?.orderVisible);
  const [editor, setEditor] = useState<{ id: string; row: HTMLButtonElement } | null>(null);
  const zone = editor && groups?.find(group => group.zone.id === editor.id)?.zone;
  useEffect(() => { if (editor && !zone) setEditor(null); }, [editor, zone]);
  const edit = (e: SyntheticEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const row = e.currentTarget;
    if (row.value) setEditor({ id: row.value, row });
  };
  const hint = 'Right-click or press Shift+F10 to edit appearance. ' + order.props.title;
  return <><Dropdown label={rail ? 'Filter by zone' : 'Board zone'} className={rail ? 'rail-filter' : 'board-zone-picker'}
    value={scope?.current?.zone.id ?? ''} options={options} filter="Filter zones…" onChange={id => scope?.choose(id || null)}
    optionInteractions={option => ({
      ...(option.id && {
        ...order.props, title: hint, 'aria-description': hint,
        'aria-haspopup': 'dialog', 'aria-expanded': editor?.id === option.id,
        'aria-keyshortcuts': order.props['aria-keyshortcuts'] + ' Shift+F10 ContextMenu',
      }),
      onContextMenu: edit,
      onClickCapture(e) { if (e.ctrlKey) edit(e); },
      onKeyDown(e) {
        if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) edit(e);
        else if (option.id) order.props.onKeyDown?.(e);
      },
    })} />
    {scope && editor && zone && <ZoneMenu key={zone.id} zone={zone} at={editor.row}
      onSave={values => scope.editZone({ type: 'editZone', id: zone.id, ...values })}
      onClose={() => setEditor(current => current === editor ? null : current)} />}
    <span className="sr-only" role="status">{order.announcement}</span></>;
}
