// The chat screen's left rail: every session grouped Needs you, Working, Idle, like the Claude
// app's sidebar, with a zone filter. Choosing a row opens that chat.
import { memo, useMemo, useState, type CSSProperties } from 'react';
import type { Layout, SessionView, ZoneLayout } from '../../../shared/types.ts';
import { ago } from '../ago.ts';
import { isAnswered, isBlocked, isDone, needLabel, titleOf } from '../briefing.ts';
import { interruptionLabel, isInterrupted, limitReady } from '../../../shared/interruption.ts';
import { zonesWithCards } from '../components/Canvas.tsx';
import { zoneHue, ZoneMark } from '../components/ZoneMark.tsx';
import { Creature } from '../creature/Creature.tsx';
import { creatureOf } from '../creature/generate.ts';
import { MatrixGlyph } from '../micro/MatrixGlyph.tsx';
import { Roll } from '../micro/Roll.tsx';
import { matrixStateOf } from '../micro/status.ts';

export interface RailGroup { key: 'interrupted' | 'needs' | 'done' | 'working' | 'idle'; label: string; sessions: SessionView[] }

/** Groups the sessions visible under the current zone filter. */
export function railGroups(inZone: SessionView[]): RailGroup[] {
  const groups: RailGroup[] = [
    { key: 'interrupted', label: 'Interrupted', sessions: inZone.filter(isInterrupted) },
    { key: 'needs', label: 'Needs you', sessions: inZone.filter((s) => isBlocked(s) && !isInterrupted(s)) },
    { key: 'done', label: 'Done', sessions: inZone.filter(isDone) },
    { key: 'working', label: 'Working', sessions: inZone.filter((s) => s.state === 'working') },
    { key: 'idle', label: 'Idle', sessions: inZone.filter((s) => s.state === 'idle' || s.state === 'unknown') },
  ];
  return groups.filter((g) => g.sessions.length > 0);
}

function detailOf(s: SessionView, now: number): string | null {
  if (s.interruption && isInterrupted(s)) return interruptionLabel(s.interruption, now);
  if (s.state === 'needs_you') return isAnswered(s) ? 'answered' : needLabel(s.need);
  if (s.state === 'working') return s.activity;
  return null;
}

function Chevron() {
  return <svg className="i chev" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5l3-3" /></svg>;
}

export interface RailProps {
  projectIds?: ReadonlySet<string>;
  sessions: SessionView[];
  layout: Layout;
  currentId: string;
  now: number;
  onOpen(id: string, trigger: HTMLButtonElement, keyboard: boolean): void;
  /** "+ New session" (⌘N), in the zone filtered to when there is one. */
  onNewSession(zone: ZoneLayout | null): void;
}

export const Rail = memo(function Rail({ projectIds, sessions, layout, currentId, now, onOpen, onNewSession }: RailProps) {
  const [zoneId, setZoneId] = useState<string | null>(null);
  const zones = useMemo(() => zonesWithCards(sessions, layout), [sessions, layout]);
  const selected = zones.find(({ zone }) => zone.id === zoneId);
  const zone = selected?.zone ?? null;
  const visible = selected?.cards ?? sessions;
  const groups = useMemo(() => railGroups(visible), [visible]);

  return (
    <nav className="rail" aria-label="Sessions">
      <span className="rail-filter">
        <span className="hues" aria-hidden="true">
          {zone ? <span style={{ '--zone-hue': zoneHue(zone) } as CSSProperties}><ZoneMark icon={zone.icon} /></span>
            : zones.slice(0, 4).map(({ zone: z }) => <i key={z.id} style={{ background: zoneHue(z) }} />)}
        </span>
        <span className="label">{zone ? zone.name : 'All zones'}</span>
        <Chevron />
        <select aria-label="Filter by zone" value={zone?.id ?? ''} onChange={(e) => setZoneId(e.target.value === '' ? null : e.target.value)}>
          <option value="">All zones</option>
          {zones.map(({ zone: z }) => <option key={z.id} value={z.id}>{z.name}</option>)}
        </select>
      </span>
      <div className="rail-sessions">
        {groups.map((g) => (
          <section key={g.key} className="rail-group" aria-label={g.label}>
            <h2><MatrixGlyph state={g.key} />{g.label}<Roll className="n" value={g.sessions.length} /></h2>
            {g.sessions.map((s) => {
              const detail = detailOf(s, now);
              const quiet = g.key === 'idle';
              // A row that waits (needs you, done, interrupted) shows its own plate before its
              // word: approval, question, answered, to look at and the rest, each with its motion.
              const plate = g.key === 'needs' || g.key === 'done' || g.key === 'interrupted' ? matrixStateOf(s) : null;
              return (
                <button
                  key={s.id}
                  type="button"
                  className={`rail-row${quiet ? ' is-idle' : ''}${detail === 'answered' && isDone(s) ? ' is-answered' : g.key === 'needs' ? ' is-needs' : g.key === 'done' ? ' is-done' : g.key === 'interrupted' ? (s.interruption && limitReady(s.interruption, now) ? ' is-ready-continue' : ' is-interrupted') : ''}${s.id === currentId ? ' is-selected' : ''}`}
                  aria-current={s.id === currentId ? 'page' : undefined}
                  title={titleOf(s)}
                  onClick={e => onOpen(s.id, e.currentTarget, e.detail === 0)}
                >
                  <Creature {...(projectIds?.has(s.id) ? { provider: 'orchestrator' as const } : creatureOf(s))} label={s.acp?.name} state={isDone(s) ? 'done' : s.state} size={20} />
                  <span className="body">
                    <span className="t">{titleOf(s)}</span>
                    {!quiet && (
                      <span className="d">{plate && <MatrixGlyph state={plate} />}<span>{detail ?? ''}</span><span className="age">{ago(s.stateSince, now)}</span></span>
                    )}
                  </span>
                </button>
              );
            })}
          </section>
        ))}
      </div>
      <button type="button" className="rail-new" aria-keyshortcuts="Meta+N" onClick={() => onNewSession(zone)}>
        <svg className="i" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>
        New session<kbd>⌘N</kbd>
      </button>
    </nav>
  );
});
