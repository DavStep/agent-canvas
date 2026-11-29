// Settings → Routines: the built-in routines, each off until the owner turns it on, and every
// scheduled message, with its rhythm and next run in words, its state (waiting for a limit,
// paused, paused by itself after failures), Pause, Run now, Edit, Delete, and the history of its
// last runs with their outcome and a link to the chat. Built from the Settings rows (rows.tsx).
import { useState } from 'react';
import { createPortal } from 'react-dom';
import type { RoutineInfo, ScheduleRun, ScheduleView } from '../../../shared/schedule/types.ts';
import { clockWords, whenWords } from '../../../shared/schedule/words.ts';
import { Group, Row, Switch } from '../profile/rows.tsx';
import { AlarmIcon, statusWords } from './ScheduleBadge.tsx';
import { ScheduleDialog } from './ScheduleDialog.tsx';
import { errorText, scheduleOp, useScheduleState } from './store.ts';

export interface RoutinesSettingsProps {
  /** Whether a chat is a card (the history's link), and opening it (the page closes first). */
  canOpenChat?(sessionId: string): boolean;
  onOpenChat?(sessionId: string): void;
}

const OUTCOME: Record<ScheduleRun['outcome'], string> = { queued: 'Queued', sent: 'Sent', skipped: 'Skipped', failed: 'Failed', cancelled: 'Cancelled' };

function History({ runs, zone, canOpenChat, onOpenChat }: { runs: ScheduleRun[]; zone: string } & RoutinesSettingsProps) {
  const now = Date.now();
  if (runs.length === 0) return <p className="pf-quiet sch-history-empty">No runs yet.</p>;
  return (
    <ol className="sch-history" aria-label="Last runs">
      {runs.map((r) => (
        <li key={r.id} className={`sch-run is-${r.outcome}`}>
          <i className="sch-dot" aria-hidden="true" />
          <span className="sch-run-when">{clockWords(r.at, now, zone)}</span>
          <span className="sch-run-what"><b>{OUTCOME[r.outcome]}</b>{r.manual ? ' · run now' : ''}{r.late ? ` · late, it was due ${clockWords(r.dueAt, now, zone)}` : ''}
            {r.waitedForLimit ? ' · after the limit reset' : ''} · {r.detail}</span>
          {r.sessionId && onOpenChat && (canOpenChat?.(r.sessionId) ?? true) && (
            <button type="button" className="t-btn ghost sch-link" onClick={() => onOpenChat(r.sessionId!)}>Open chat</button>
          )}
        </li>
      ))}
    </ol>
  );
}

function ScheduleRow({ v, zone, onEdit, ...open }: { v: ScheduleView; zone: string; onEdit(v: ScheduleView): void } & RoutinesSettingsProps) {
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const now = Date.now();
  const act = (fn: () => Promise<unknown>) => () => {
    setBusy(true);
    setError(null);
    fn().catch((err: unknown) => setError(errorText(err))).finally(() => setBusy(false));
  };
  const canEdit = !(v.routine && v.when.kind === 'limitReset');
  return (
    <div className={`sch-row is-${v.status}`} data-schedule-id={v.id}>
      <div className="sch-row-head">
        <div className="pf-setting-text">
          <span className="pf-setting-name">{v.routine ? 'Its schedule' : v.title}</span>
          <span className="pf-quiet">{v.routine ? '' : `To ${v.targetLabel} · `}{whenWords(v.when, now, zone)}</span>
          <span className={`sch-status is-${v.status}`}><i className="sch-dot" aria-hidden="true" />{statusWords(v, now, zone)}</span>
          {error && <span className="lk-error" role="alert">{error}</span>}
        </div>
        <div className="sch-actions">
          <button type="button" className="t-btn outline" disabled={busy} onClick={act(() => scheduleOp({ type: 'runNow', id: v.id }))}>Run now</button>
          {!v.routine && <button type="button" className="t-btn outline" disabled={busy || v.status === 'done'} onClick={act(() => scheduleOp({ type: 'pause', id: v.id, paused: !v.paused }))}>{v.paused ? 'Resume' : 'Pause'}</button>}
          {canEdit && <button type="button" className="t-btn outline" disabled={busy} onClick={() => onEdit(v)}>Edit</button>}
          <button type="button" className="t-btn outline" aria-expanded={shown} onClick={() => setShown((s) => !s)}>History{v.history.length > 0 ? ` (${v.history.length})` : ''}</button>
          <button type="button" className="t-btn ghost sch-delete" disabled={busy} aria-label={`Delete ${v.title}`}
            onClick={act(() => scheduleOp({ type: 'delete', id: v.id }))}>Delete</button>
        </div>
      </div>
      {shown && <History runs={v.history} zone={zone} {...open} />}
    </div>
  );
}

function RoutineRow({ r, v, zone, onEdit, ...open }: { r: RoutineInfo; v: ScheduleView | undefined; zone: string; onEdit(v: ScheduleView): void } & RoutinesSettingsProps) {
  const [error, setError] = useState<string | null>(null);
  const on = v !== undefined && !v.paused;
  const id = `sch-routine-${r.id}`;
  const toggle = (next: boolean) => {
    setError(null);
    scheduleOp({ type: 'routine', routine: r.id, on: next }).catch((err: unknown) => setError(errorText(err)));
  };
  return (
    <div className={`sch-routine${on ? ' is-on' : ''}`} data-routine={r.id}>
      <Row id={id} name={r.title} hint={error ?? r.unavailable ?? r.description}>
        <Switch labelledBy={id} on={on} disabled={r.unavailable !== null && !on} onChange={toggle} />
      </Row>
      {v && <ScheduleRow v={v} zone={zone} onEdit={onEdit} {...open} />}
    </div>
  );
}

export function RoutinesSettings(props: RoutinesSettingsProps) {
  const { schedules, routines, zone } = useScheduleState();
  const [dialog, setDialog] = useState<{ edit?: ScheduleView } | null>(null);
  const own = schedules.filter((s) => !s.routine);
  return (<>
    <Group title="Routines" titleId="sch-routines-title" hint="Built-in routines. Each is off until you turn it on.">
      {routines.map((r) => <RoutineRow key={r.id} r={r} v={schedules.find((s) => s.routine === r.id)} zone={zone} onEdit={(v) => setDialog({ edit: v })} {...props} />)}
    </Group>
    <section className="pf-group sch-group" aria-labelledby="sch-own-title">
      <div className="sch-group-head">
        <h4 className="pf-group-title" id="sch-own-title">Scheduled messages</h4>
        <button type="button" className="t-btn outline sch-new" onClick={() => setDialog({})}><AlarmIcon />New schedule</button>
      </div>
      <p className="pf-quiet pf-group-hint">Times are your Mac’s ({zone}). A run that came due while the app was closed goes once when it opens, marked late.</p>
      <div className="pf-card"><div className="pf-card-in">
        {own.length === 0
          ? <p className="pf-quiet sch-empty">Nothing is scheduled. Right-click a card and choose Schedule a message…, or add one here.</p>
          : own.map((v) => <ScheduleRow key={v.id} v={v} zone={zone} onEdit={(x) => setDialog({ edit: x })} {...props} />)}
      </div></div>
    </section>
    {dialog && createPortal(<ScheduleDialog edit={dialog.edit} onClose={() => setDialog(null)} />, document.body)}
  </>);
}
