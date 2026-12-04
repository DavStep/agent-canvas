// The chat screen's left rail: every session grouped Needs you, Working, Idle, like the Claude
// app's sidebar, with a zone filter. Choosing a row opens that chat.
import { memo, useMemo, useContext, useState } from 'react';
import type { Layout, SessionView, ZoneLayout } from '../../../shared/types.ts';
import { canPinChat, toggleChoice, useConversations } from '../canvas/conversations.ts';
import { PointMenu } from '../components/Dropdown.tsx';
import { PinMenuItem } from '../components/ChatPin.tsx';
import type { CardWait } from '../links/links.ts';
import { ago } from '../ago.ts';
import { isDone, needLabel, needsOwner, plainText, requestDetail, titleOf } from '../briefing.ts';
import { interruptionLabel, isInterrupted } from '../../../shared/interruption.ts';
import { replyReason } from '../../../shared/attention.ts';
import { cardStateOf } from '../cardState.ts';
import { ZoneFocus } from '../canvas/zoneFocus.ts';
import { ZonePicker } from '../components/ZonePicker.tsx';
import { Creature } from '../creature/Creature.tsx';
import { creatureOf } from '../creature/generate.ts';
import { MatrixGlyph } from '../micro/MatrixGlyph.tsx';
import { DotGlyph } from '../micro/DotGlyph.tsx';
import { Roll } from '../micro/Roll.tsx';

export interface RailGroup { key: 'interrupted' | 'needs' | 'unchecked' | 'done' | 'working' | 'idle'; label: string; sessions: SessionView[] }

/** Groups the sessions visible under the current zone filter. Needs you holds exactly what the top
    bar counts as needing the owner (shared/attention.ts `needsOwner`), Answered included (the owner's
    call), less the interrupted, which have their own group; so a waiting row never sits under Done. */
export function railGroups(inZone: SessionView[]): RailGroup[] {
  const unchecked: SessionView[] = [];
  const done: SessionView[] = [];
  for (const s of inZone) {
    if (!isDone(s) || needsOwner(s)) continue;
    if (replyReason(s) === 'unchecked') unchecked.push(s);
    else done.push(s);
  }
  const groups: RailGroup[] = [
    { key: 'interrupted', label: 'Interrupted', sessions: inZone.filter(isInterrupted) },
    { key: 'needs', label: 'Needs you', sessions: inZone.filter((s) => needsOwner(s) && !isInterrupted(s)) },
    { key: 'working', label: 'Working', sessions: inZone.filter((s) => s.state === 'working') },
    { key: 'unchecked', label: 'Unchecked', sessions: unchecked },
    { key: 'done', label: 'Done', sessions: done },
    { key: 'idle', label: 'Idle', sessions: inZone.filter((s) => s.state === 'idle' || s.state === 'unknown') },
  ];
  return groups.filter((g) => g.sessions.length > 0);
}

function detailOf(s: SessionView, now: number): string | null {
  if (s.interruption && isInterrupted(s)) return interruptionLabel(s.interruption, now);
  if (s.state === 'needs_you') return plainText(requestDetail(s)) || (s.need === 'reply' ? null : needLabel(s.need));
  if (s.stopped && s.state === 'idle') return 'Stopped';
  if (s.activity && s.activity !== 'Working') return s.activity;
  return s.lastPrompt ? plainText(s.lastPrompt) : null;
}

/** A row's colour: its state's ink, as on its card. */
function rowTone(state: ReturnType<typeof cardStateOf>): string {
  if (state.key === 'ready') return ' is-ready-continue';
  return state.ink === 'working' || state.ink === 'idle' ? '' : ` is-${state.ink}`;
}

export interface RailProps {
  projectIds?: ReadonlySet<string>;
  pins?: readonly string[];
  waits?: ReadonlyMap<string, CardWait>;
  sessions: SessionView[];
  layout: Layout;
  currentId: string;
  now: number;
  onOpen(id: string, trigger: HTMLButtonElement, keyboard: boolean): void;
  /** "+ New session" (⌘N), in the zone filtered to when there is one. */
  onNewSession(zone: ZoneLayout | null): void;
}

export const Rail = memo(function Rail({ projectIds, pins, waits, sessions, currentId, now, onOpen, onNewSession }: RailProps) {
  const prefs = useConversations();
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const pinnedIds = useMemo(() => new Set(pins ?? prefs.pins), [pins, prefs.pins]);
  const selected = useContext(ZoneFocus)?.current;
  const zone = selected?.zone ?? null;
  const visible = useMemo(() => {
    if (!selected) return sessions;
    const ids = new Set(selected.cards.map(s => s.id));
    return sessions.filter(s => ids.has(s.id));
  }, [selected, sessions]);
  const groups = useMemo(() => railGroups(visible), [visible]);

  const menuChat = menu && visible.find(s => s.id === menu.id);
  return (
    <nav className="rail" aria-label="Sessions">
      <ZonePicker rail sessions={sessions} />
      <div className="rail-sessions">
        {groups.map((g) => (
          <section key={g.key} className="rail-group" aria-label={g.label}>
            <h2><MatrixGlyph state={g.key} />{g.label}<Roll className="n" value={g.sessions.length} /></h2>
            {g.sessions.map((s) => {
              const detail = detailOf(s, now);
              const shown = cardStateOf(s, now);
              return (
                <button
                  key={s.id}
                  type="button"
                  className={`rail-row${g.key === 'idle' ? ' is-idle' : rowTone(shown)}${s.id === currentId ? ' is-selected' : ''}`}
                  aria-current={s.id === currentId ? 'page' : undefined}
                  title={titleOf(s)}
                  onContextMenu={e => {
                    if (!canPinChat(s, prefs, projectIds, waits)) return;
                    e.preventDefault();
                    setMenu({ id: s.id, x: e.clientX, y: e.clientY });
                  }}
                  onKeyDown={e => {
                    if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return;
                    if (!canPinChat(s, prefs, projectIds, waits)) return;
                    e.preventDefault();
                    e.stopPropagation();
                    const rect = e.currentTarget.getBoundingClientRect();
                    setMenu({ id: s.id, x: rect.left + 12, y: rect.bottom });
                  }}
                  onClick={e => onOpen(s.id, e.currentTarget, e.detail === 0)}
                >
                  <Creature {...(projectIds?.has(s.id) ? { provider: 'orchestrator' as const } : creatureOf(s))} label={s.acp?.name} state={isDone(s) ? 'done' : s.state} size={20} />
                  <span key={shown.key} className="body">
                    <span className="t">{titleOf(s)}</span>
                    <span className="d"><span>{detail ?? ''}</span><span className="age">{ago(s.stateSince, now)}</span></span>
                  </span>
                  {pinnedIds.has(s.id) && canPinChat(s, prefs, projectIds, waits) && <span className="rail-pin" role="img" aria-label="Pinned" title="Pinned"><DotGlyph name="pin" /></span>}
                </button>
              );
            })}
          </section>
        ))}
      </div>
      {menu && menuChat && canPinChat(menuChat, prefs, projectIds, waits) &&
        <PointMenu at={menu} label={`${titleOf(menuChat)} actions`} className="menu card-menu" onClose={() => setMenu(null)}>
          <PinMenuItem pinned={pinnedIds.has(menu.id)} onClick={() => { toggleChoice('pins', menu.id); setMenu(null); }} />
        </PointMenu>}
      <button type="button" className="rail-new" aria-keyshortcuts="Meta+N" onClick={() => onNewSession(zone)}>
        <svg className="i" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>
        New session<kbd>⌘N</kbd>
      </button>
    </nav>
  );
});
