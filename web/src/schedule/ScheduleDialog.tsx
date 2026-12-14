import { Dropdown } from '../components/Dropdown.tsx';
// "Schedule a message…": what to send, where, and when, with the next run said in plain words as
// it is picked. Opened from a card's menu (the chat is fixed) or from Settings → Routines (the
// owner picks a chat, a project's orchestrator, a new task in a folder, or the canvas agent).
// Quick picks cover the common times ("In 2 hours", "Every weekday 09:00", "Every night 02:00",
// "When the limit resets"); Once, Repeat and When the limit resets fine-tune them. A native modal
// <dialog> in the New session dialog's shape (overlays.css), so it enters and leaves alike.
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { nextCron, wallDate, zonedTime } from '../../../shared/schedule/cron.ts';
import { RESET_UNAVAILABLE, supportsReset, type ScheduleTarget, type ScheduleTargets, type ScheduleView, type ScheduleWhen } from '../../../shared/schedule/types.ts';
import { hhmm, nextWords, parseWhen, whenWords } from '../../../shared/schedule/words.ts';
import { useClosing } from '../useClosing.ts';
import { errorText, scheduleOp, scheduleTargets, useScheduleState } from './store.ts';

type Mode = 'once' | 'repeat' | 'limit';
type Freq = 'day' | 'weekday' | 'week' | 'hour' | 'custom';
type TargetKind = 'session' | 'project' | 'new' | 'agent';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const pad = (n: number) => String(n).padStart(2, '0');

/** "2026-11-30T09:00", the datetime-local field's value, for an instant on the wall in `zone`. */
export function localValue(at: number, zone: string): string {
  const w = wallDate(at, zone);
  return `${w.y}-${pad(w.m + 1)}-${pad(w.d)}T${pad(w.hour)}:${pad(w.minute)}`;
}

/** The instant a datetime-local value names on the wall in `zone`, or null. */
export function fromLocalValue(value: string, zone: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value);
  return m ? zonedTime(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), zone) : null;
}

/** The picker's fields for a cron, as far as they cover it. */
export function cronFields(cron: string): { freq: Freq; time: string; weekday: number } {
  const f = cron.trim().split(/\s+/);
  const [mi, h, dom, mon, dow] = f as [string, string, string, string, string];
  const num = (v: string) => /^\d+$/.test(v);
  if (f.length === 5 && num(mi) && dom === '*' && mon === '*') {
    if (h === '*' && dow === '*') return { freq: 'hour', time: hhmm(0, Number(mi)), weekday: 1 };
    if (num(h)) {
      const time = hhmm(Number(h), Number(mi));
      if (dow === '*') return { freq: 'day', time, weekday: 1 };
      if (dow === '1-5') return { freq: 'weekday', time, weekday: 1 };
      if (/^[0-6]$/.test(dow)) return { freq: 'week', time, weekday: Number(dow) };
    }
  }
  return { freq: 'custom', time: '09:00', weekday: 1 };
}

/** The cron the Repeat fields make. */
export function cronOf(freq: Freq, time: string, weekday: number, custom: string): string {
  const [h, m] = time.split(':').map(Number) as [number, number];
  switch (freq) {
    case 'day': return `${m} ${h} * * *`;
    case 'weekday': return `${m} ${h} * * 1-5`;
    case 'week': return `${m} ${h} * * ${weekday}`;
    case 'hour': return `${m} * * * *`;
    case 'custom': return custom.trim();
  }
}

export interface ScheduleDialogProps {
  /** The chat it goes to, fixed (opened from its card's menu). */
  target?: ScheduleTarget;
  targetName?: string;
  /** The schedule being edited. */
  edit?: ScheduleView;
  onClose(): void;
}

export function ScheduleDialog({ target: fixed, targetName, edit, onClose }: ScheduleDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const exit = useClosing(onClose);
  const close = exit.close;
  const { zone } = useScheduleState();
  const [now] = useState(() => Date.now());
  const routine = edit?.routine !== undefined;
  const lockedTarget = fixed ?? edit?.target;

  const initial = useMemo(() => {
    const when = edit?.when;
    const soon = Math.ceil((now + 3_600_000) / 300_000) * 300_000;
    const cron = when?.kind === 'cron' ? cronFields(when.cron) : { freq: 'weekday' as Freq, time: '09:00', weekday: 1 };
    return {
      mode: (when?.kind === 'cron' ? 'repeat' : when?.kind === 'limitReset' ? 'limit' : 'once') as Mode,
      onceAt: localValue(when?.kind === 'once' ? when.at : soon, zone),
      ...cron,
      custom: when?.kind === 'cron' ? when.cron : '0 9 * * 1-5',
      limitRepeat: when?.kind === 'limitReset' ? when.repeat : false,
    };
  }, []);
  const [mode, setMode] = useState<Mode>(initial.mode);
  const [onceAt, setOnceAt] = useState(initial.onceAt);
  const [freq, setFreq] = useState<Freq>(initial.freq);
  const [time, setTime] = useState(initial.time);
  const [weekday, setWeekday] = useState(initial.weekday);
  const [custom, setCustom] = useState(initial.custom);
  const [limitRepeat, setLimitRepeat] = useState(initial.limitRepeat);
  const [text, setText] = useState(edit?.prompt ?? '');
  const [title, setTitle] = useState(edit?.title ?? '');
  const [kind, setKind] = useState<TargetKind>('session');
  const [sessionId, setSessionId] = useState('');
  const [folder, setFolder] = useState('');
  const [provider, setProvider] = useState<'claude' | 'codex'>('claude');
  const [choices, setChoices] = useState<ScheduleTargets | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
    (routine ? dialog.current?.querySelector<HTMLElement>('.sd-quick button') : promptRef.current)?.focus();
    if (!lockedTarget || lockedTarget.kind === 'session') {
      scheduleTargets().then((t) => {
        setChoices(t);
        setSessionId((v) => v || t.sessions[0]?.id || '');
        setFolder((v) => v || t.projects[0]?.cwd || '');
      }, (err: unknown) => setError(errorText(err)));
    }
  }, []);

  const selected = lockedTarget ?? (kind === 'session' ? { kind: 'session' as const, id: sessionId } : null);
  const resetAllowed = !selected || supportsReset(selected, selected.kind === 'session'
    ? choices?.sessions.find(s => s.id === selected.id)?.provider : undefined);

  /** The time picked, or why it does not work. */
  const when = useMemo((): ScheduleWhen | string => {
    try {
      if (mode === 'limit') return resetAllowed ? { kind: 'limitReset', repeat: limitRepeat } : RESET_UNAVAILABLE;
      if (mode === 'once') {
        const at = fromLocalValue(onceAt, zone);
        if (at === null) return 'Pick a date and time.';
        if (at <= Date.now()) return 'That time has passed.';
        return { kind: 'once', at };
      }
      const cron = cronOf(freq, time, weekday, custom);
      return parseWhen(cron, Date.now(), zone);
    } catch (err) {
      return errorText(err);
    }
  }, [mode, onceAt, freq, time, weekday, custom, limitRepeat, zone, resetAllowed]);

  const preview = typeof when === 'string' ? null : (() => {
    const t = Date.now();
    const next = when.kind === 'once' ? when.at : when.kind === 'cron' ? nextCron(when.cron, t, zone) : null;
    return { rhythm: whenWords(when, t, zone), next: next === null ? null : nextWords(next, t, zone) };
  })();

  const target = (): ScheduleTarget | null => {
    if (lockedTarget) return lockedTarget;
    if (kind === 'session') return sessionId ? { kind: 'session', id: sessionId } : null;
    if (kind === 'project') return folder ? { kind: 'project', cwd: folder } : null;
    if (kind === 'new') return folder ? { kind: 'new', cwd: folder, provider, model: null, effort: null, mode: null, title: title.trim() || null } : null;
    return { kind: 'agent' };
  };
  const needsPrompt = !(routine && edit?.target.kind === 'routine');
  const ready = typeof when !== 'string' && (!needsPrompt || text.trim() !== '') && target() !== null && !saving;

  const quick = (pick: () => void) => () => { pick(); setError(null); };
  const quicks: { label: string; run(): void }[] = [
    ...(!routine || edit?.when.kind === 'once' ? [
      { label: 'In 1 hour', run: () => { setMode('once'); setOnceAt(localValue(Math.ceil((Date.now() + 3_600_000) / 60_000) * 60_000, zone)); } },
      { label: 'In 2 hours', run: () => { setMode('once'); setOnceAt(localValue(Math.ceil((Date.now() + 7_200_000) / 60_000) * 60_000, zone)); } },
      { label: 'Tomorrow 09:00', run: () => { const w = wallDate(Date.now(), zone); setMode('once'); setOnceAt(localValue(zonedTime(w.y, w.m, w.d + 1, 9, 0, zone), zone)); } },
    ] : []),
    ...(!routine || edit?.when.kind === 'cron' ? [
      { label: 'Every weekday 09:00', run: () => { setMode('repeat'); setFreq('weekday'); setTime('09:00'); } },
      { label: 'Every night 02:00', run: () => { setMode('repeat'); setFreq('day'); setTime('02:00'); } },
    ] : []),
    ...(!routine && resetAllowed ? [{ label: 'When the limit resets', run: () => { setMode('limit'); setLimitRepeat(false); } }] : []),
  ];

  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    const t = target();
    if (!ready || typeof when === 'string' || t === null) return;
    setSaving(true);
    setError(null);
    try {
      if (edit) {
        await scheduleOp({ type: 'update', id: edit.id, when, ...(needsPrompt ? { prompt: text } : {}), ...(title.trim() && !routine ? { title: title.trim() } : {}) });
      } else {
        await scheduleOp({ type: 'create', draft: { target: t, prompt: text, when, ...(title.trim() ? { title: title.trim() } : {}) } });
      }
      close();
    } catch (err) {
      setError(errorText(err));
      setSaving(false);
    }
  };

  const toName = targetName ?? edit?.targetLabel;
  return (
    <dialog
      ref={dialog}
      className={`ns sd${exit.closing ? ' is-closing' : ''}`}
      aria-labelledby="sd-title"
      onCancel={(e) => { e.preventDefault(); close(); }}
      onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}
    >
      <form className="ns-panel sd-panel" onSubmit={save}>
        <header className="ns-head">
          <h2 id="sd-title">{edit ? `Edit “${edit.title}”` : toName ? `Schedule a message to ${toName}` : 'Schedule a message'}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={close}>
            <svg className="i" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" /></svg>
          </button>
        </header>

        {!lockedTarget && (
          <fieldset className="sd-target">
            <legend>Send to</legend>
            <span className="ns-seg" role="radiogroup" aria-label="Send to">
              {([['session', 'A chat'], ['project', 'A project'], ['new', 'A new task'], ['agent', 'Canvas agent']] as const).map(([id, label]) => (
                <label key={id} className={`ns-seg-btn${kind === id ? ' is-on' : ''}`}>
                  <input type="radio" name="sd-kind" value={id} checked={kind === id} onChange={() => setKind(id)} />{label}
                </label>
              ))}
            </span>
            {kind === 'session' && (
              <Dropdown className="sd-select" label="Chat" value={sessionId} onChange={setSessionId}
                display={choices && !choices.sessions.length ? 'No chats on the canvas' : undefined}
                disabled={!choices?.sessions.length} options={(choices?.sessions ?? []).map(s => ({ id: s.id, label: s.name + ' · ' + s.folder }))} />
            )}
            {(kind === 'project' || kind === 'new') && (
              <div className="sd-row">
                <Dropdown className="sd-select" label="Folder" value={folder} onChange={setFolder}
                  display={choices && !choices.projects.length ? 'No project folders yet' : undefined}
                  disabled={!choices?.projects.length} options={(choices?.projects ?? []).map(p => ({ id: p.cwd, label: p.name + ' · ' + p.cwd }))} />
                {kind === 'new' && (
                  <Dropdown className="sd-select sd-provider" label="Provider" value={provider} onChange={v => setProvider(v as 'claude' | 'codex')}
                    options={[{ id: 'claude', label: 'Claude' }, { id: 'codex', label: 'Codex' }]} />
                )}
              </div>
            )}
            <p className="lk-note">{kind === 'project' ? 'Handed to the project’s orchestrator, which picks or starts the chat for it.'
              : kind === 'new' ? 'Starts a new chat in that folder, as New session does.'
                : kind === 'agent' ? 'Starts a new conversation with the canvas agent.' : 'Sent as the chat’s next turn, in its own model and permissions.'}</p>
          </fieldset>
        )}

        {needsPrompt && (
          <label className="lk-prompt">Message
            <textarea ref={promptRef} rows={4} value={text} placeholder="What it should do then" onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void save(); } }} />
          </label>
        )}

        <fieldset className="sd-when">
          <legend>When</legend>
          {quicks.length > 0 && (
            <div className="sd-quick" role="group" aria-label="Quick picks">
              {quicks.map((q) => <button key={q.label} type="button" className="sd-chip" onClick={quick(q.run)}>{q.label}</button>)}
            </div>
          )}
          {!routine && (
            <span className="ns-seg" role="radiogroup" aria-label="How often">
              {([['once', 'Once'], ['repeat', 'Repeat'], ['limit', 'When the limit resets']] as const).filter(([id]) => id !== 'limit' || resetAllowed).map(([id, label]) => (
                <label key={id} className={`ns-seg-btn${mode === id ? ' is-on' : ''}`}>
                  <input type="radio" name="sd-mode" value={id} checked={mode === id} onChange={() => setMode(id)} />{label}
                </label>
              ))}
            </span>
          )}
          {mode === 'once' && (
            <input className="sd-input" type="datetime-local" aria-label="Date and time" value={onceAt} onChange={(e) => setOnceAt(e.target.value)} />
          )}
          {mode === 'repeat' && (
            <div className="sd-row">
              <Dropdown className="sd-select" label="Repeat" value={freq} onChange={v => setFreq(v as Freq)}
                options={[{ id: 'day', label: 'Every day' }, { id: 'weekday', label: 'Every weekday' }, { id: 'week', label: 'Every week' },
                  { id: 'hour', label: 'Every hour' }, { id: 'custom', label: 'Custom (cron)' }]} />
              {freq === 'week' && (
                <Dropdown className="sd-select" label="Day" value={String(weekday)} onChange={v => setWeekday(Number(v))}
                  options={DAYS.map((label, i) => ({ id: String(i), label }))} />
              )}
              {freq !== 'custom' && freq !== 'hour' && (
                <input className="sd-input sd-time" type="time" aria-label="At" value={time} onChange={(e) => setTime(e.target.value || '09:00')} />
              )}
              {freq === 'hour' && (
                <label className="sd-inline">at minute
                  <input className="sd-input sd-minute" type="number" min={0} max={59} value={Number(time.split(':')[1])} onChange={(e) => setTime(hhmm(0, Math.max(0, Math.min(59, Number(e.target.value) || 0))))} />
                </label>
              )}
              {freq === 'custom' && (
                <input className="sd-input sd-cron" aria-label="Cron" spellCheck={false} value={custom} placeholder="0 9 * * 1-5" onChange={(e) => setCustom(e.target.value)} />
              )}
            </div>
          )}
          {mode === 'limit' && resetAllowed && (
            <label className="lk-check"><input type="checkbox" checked={limitRepeat} onChange={(e) => setLimitRepeat(e.target.checked)} />Every time a usage limit resets, not only the next</label>
          )}
          <p className="sd-preview" aria-live="polite">
            {typeof when === 'string' ? <span className="sd-bad">{when}</span> : (<>
              <span className="sd-rhythm">{preview!.rhythm}</span>
              {preview!.next !== null && <> · next {preview!.next}</>}
              {mode === 'limit' && <> · it waits while a limit holds the chat’s provider, then runs once</>}
            </>)}
            <span className="sd-zone"> · your time ({zone})</span>
          </p>
        </fieldset>

        {!routine && (
          <label className="lk-prompt sd-name">Name <span className="sd-optional">optional</span>
            <input className="sd-input" value={title} maxLength={100} placeholder={text.split('\n')[0]?.slice(0, 60) || 'Named after the message'} onChange={(e) => setTitle(e.target.value)} />
          </label>
        )}
        <p className="lk-note">When it comes due it goes through the queue as a message sent by hand: a busy chat gets it after its turn, a project at its max running holds it, and a usage limit holds it until the reset.</p>
        {error && <p className="lk-error" role="alert">{error}</p>}

        <footer className="ns-foot">
          <span className="hint"><kbd>↵</kbd> save<span className="sep">·</span><kbd>⇧↵</kbd> new line</span>
          <button type="button" className="t-btn ghost" onClick={close}>Cancel</button>
          <button type="submit" className={`t-btn ns-start${ready ? ' is-ready' : ''}`} disabled={!ready}>{saving ? 'Saving…' : edit ? 'Save' : 'Schedule'}</button>
        </footer>
      </form>
    </dialog>
  );
}
