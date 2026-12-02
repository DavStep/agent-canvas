import { Dropdown } from '../components/Dropdown.tsx';
// Settings → Workflows (docs/workflows.md): a project's reusable pipelines, their step lists, and
// the runs going on now. The question the page answers is "what will run when I (or an agent) start
// this, and is a run waiting for me?". So each workflow reads as its chain of steps, a step that
// waits for the owner's look says so, a run that needs the owner shows its step's buttons, and the
// editor checks a draft as it is typed with the same validator main saves with.
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  MAX_DESCRIPTION, MAX_DONE, MAX_NAME, MAX_STEP_TITLE, MAX_STEPS, STEP_STATE_LABEL, validateWorkflow,
  type WorkflowDraft, type WorkflowProblem, type WorkflowProjectView, type WorkflowReply, type WorkflowRequest, type WorkflowStep, type WorkflowView,
} from '../../../shared/workflows.ts';
import { workflows } from '../bridge.ts';
import { Picker } from '../chat/Composer.tsx';
import { errorText } from '../preview/BrowserTab.tsx';
import { Group } from '../profile/rows.tsx';
import { StepActions, StepDots, toneOf } from './StepRow.tsx';
import { runAction, useWorkflowRuns } from './store.ts';

type Projects = Extract<WorkflowReply, { op: 'projects' }>['projects'];
const call = <K extends WorkflowReply['op']>(req: WorkflowRequest): Promise<Extract<WorkflowReply, { op: K }>> =>
  workflows(req) as Promise<Extract<WorkflowReply, { op: K }>>;

const SOURCE: Record<WorkflowView['source'], string> = { builtin: 'Shipped', project: 'Project', override: 'Edited copy' };

/** "Reproduce → Fix → Review", side-by-side steps joined with "+". */
export function chainLine(steps: readonly Pick<WorkflowStep, 'id' | 'title' | 'after'>[]): string {
  const stage = new Map<string, number>();
  for (const s of steps) stage.set(s.id, s.after.length === 0 ? 0 : Math.max(...s.after.map((a) => (stage.get(a) ?? 0) + 1)));
  const columns: string[][] = [];
  for (const s of steps) (columns[stage.get(s.id)!] ??= []).push(s.title);
  return columns.filter(Boolean).map((c) => c.join(' + ')).join(' → ');
}

/** A refused save's problems, from main's error (a JSON list) or its words. */
function problemsOf(err: unknown): WorkflowProblem[] {
  const text = errorText(err);
  try {
    const parsed = JSON.parse(text.slice(text.indexOf('{'))) as { problems?: WorkflowProblem[] };
    if (Array.isArray(parsed.problems)) return parsed.problems;
  } catch { /* plain words */ }
  return [{ message: text }];
}

const blankStep = (taken: ReadonlySet<string>, after: string[]): WorkflowStep => {
  let n = taken.size + 1;
  while (taken.has(`step-${n}`)) n++;
  return { id: `step-${n}`, title: '', prompt: '{{task}}\n\n{{previous}}', provider: 'claude', model: null, effort: null, safety: 'auto', after, review: false, done: '' };
};

function Problems({ list }: { list: WorkflowProblem[] }) {
  if (list.length === 0) return null;
  return <ul className="wf-problems" role="alert">{list.map((p, i) => <li key={i}>{p.message}</li>)}</ul>;
}

function StepEditor({ step, index, all, problems, onChange, onMove, onRemove }: {
  step: WorkflowStep; index: number; all: WorkflowStep[]; problems: WorkflowProblem[];
  onChange(next: WorkflowStep): void; onMove(by: -1 | 1): void; onRemove(): void;
}) {
  const above = all.slice(0, index);
  const set = <K extends keyof WorkflowStep>(k: K, v: WorkflowStep[K]) => onChange({ ...step, [k]: v });
  const label = step.title.trim() || `Step ${index + 1}`;
  return (
    <fieldset className="wf-step-edit" aria-label={`Step ${index + 1}`}>
      <div className="wf-step-head">
        <span className="wf-step-num">{index + 1}</span>
        <input className="pf-input wf-step-title" aria-label={`Step ${index + 1} title`} value={step.title} maxLength={MAX_STEP_TITLE} placeholder="Title, e.g. Tests and typecheck"
          onChange={(e) => set('title', e.target.value)} />
        <input className="pf-input wf-step-id" aria-label={`Step ${index + 1} id`} value={step.id} title="The step’s id: {{steps.<id>.answer}} names it"
          onChange={(e) => set('id', e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))} />
        <button type="button" className="wf-icon" aria-label={`Move ${label} up`} disabled={index === 0} onClick={() => onMove(-1)}>
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 9.5 8 5.5l4 4" /></svg></button>
        <button type="button" className="wf-icon" aria-label={`Move ${label} down`} disabled={index === all.length - 1} onClick={() => onMove(1)}>
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6.5 8 10.5l4-4" /></svg></button>
        <button type="button" className="wf-icon" aria-label={`Remove ${label}`} disabled={all.length === 1} onClick={onRemove}>
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" /></svg></button>
      </div>
      <div className="wf-step-grid">
        <div className="wf-choice"><span className="pf-quiet">Provider</span>
          <Dropdown className="pf-select" label="Provider" value={step.provider} onChange={v => set('provider', v)}
            options={[{ id: 'claude', label: 'Claude' }, { id: 'codex', label: 'Codex' },
              ...(step.provider.startsWith('acp:') ? [{ id: step.provider, label: step.provider.slice(4) + ' (ACP)' }] : [])]} /></div>
        <label><span className="pf-quiet">Model</span>
          <input className="pf-input" value={step.model ?? ''} placeholder="Default" onChange={(e) => set('model', e.target.value.trim() ? e.target.value : null)} /></label>
        <label><span className="pf-quiet">Thinking</span>
          <input className="pf-input" value={step.effort ?? ''} placeholder="Default" onChange={(e) => set('effort', e.target.value.trim() ? e.target.value : null)} /></label>
        <div className="wf-choice"><span className="pf-quiet">Safety</span>
          <Dropdown className="pf-select" label="Safety" value={step.safety} onChange={v => set('safety', v as WorkflowStep['safety'])}
            title="Turbo is never part of a workflow: only your own click on a session turns it on."
            options={[{ id: 'auto', label: 'Auto' }, { id: 'strict', label: 'Strict' }]} /></div>
      </div>
      <div className="wf-waits" role="group" aria-label={`${label} waits for`}>
        <span className="pf-quiet">Starts</span>
        {above.length === 0 ? <span className="wf-waits-none">with the run</span> : (<>
          <span className="pf-quiet">after</span>
          {above.map((o) => (
            <label key={o.id} className="wf-chip-check">
              <input type="checkbox" checked={step.after.includes(o.id)}
                onChange={(e) => set('after', e.target.checked ? [...step.after, o.id] : step.after.filter((a) => a !== o.id))} />
              {o.title.trim() || o.id}
            </label>
          ))}
          {step.after.length === 0 && <span className="wf-waits-none">nothing: with the run</span>}
        </>)}
      </div>
      <label className="kb-check wf-look"><input type="checkbox" checked={step.review} onChange={(e) => set('review', e.target.checked)} />
        Wait for your look before the steps after it start</label>
      <label className="wf-field"><span className="pf-quiet">Done when</span>
        <input className="pf-input" value={step.done} maxLength={MAX_DONE} placeholder="What counts as done, e.g. the tests pass on the branch" onChange={(e) => set('done', e.target.value)} /></label>
      <label className="wf-field"><span className="pf-quiet">Prompt · <code>{'{{task}}'}</code> <code>{'{{previous}}'}</code> <code>{'{{steps.<id>.answer}}'}</code> <code>{'{{folder}}'}</code></span>
        <textarea rows={5} value={step.prompt} onChange={(e) => set('prompt', e.target.value)} aria-label={`${label} prompt`} /></label>
      <Problems list={problems} />
    </fieldset>
  );
}

function Editor({ initial, title, busy, saveProblems, onSave, onCancel }: {
  initial: WorkflowDraft; title: string; busy: boolean; saveProblems: WorkflowProblem[];
  onSave(d: WorkflowDraft): void; onCancel(): void;
}) {
  const [draft, setDraft] = useState<WorkflowDraft>(initial);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => { first.current?.focus(); }, []);
  const problems = useMemo(() => validateWorkflow(draft), [draft]);
  const setStep = (i: number, next: WorkflowStep) => setDraft((d) => {
    const old = d.steps[i]!;
    // A renamed id stays the one the steps after it wait for.
    const steps = d.steps.map((s, j) => (j === i ? next : old.id !== next.id ? { ...s, after: s.after.map((a) => (a === old.id ? next.id : a)) } : s));
    return { ...d, steps };
  });
  const move = (i: number, by: -1 | 1) => setDraft((d) => {
    const steps = [...d.steps];
    const [s] = steps.splice(i, 1);
    steps.splice(i + by, 0, s!);
    return { ...d, steps };
  });
  const remove = (i: number) => setDraft((d) => {
    const gone = d.steps[i]!;
    return { ...d, steps: d.steps.filter((_, j) => j !== i).map((s) => ({ ...s, after: s.after.filter((a) => a !== gone.id).concat(s.after.includes(gone.id) ? gone.after.filter((a) => !s.after.includes(a)) : []) })) };
  });
  const add = () => setDraft((d) => ({ ...d, steps: [...d.steps, blankStep(new Set(d.steps.map((s) => s.id)), d.steps.length ? [d.steps.at(-1)!.id] : [])] }));
  const submit = (e: FormEvent) => { e.preventDefault(); if (problems.length === 0) onSave(draft); };
  const general = [...problems, ...saveProblems].filter((p) => p.step === undefined);
  const shown = (i: number) => [...problems, ...saveProblems].filter((p) => p.step === i);
  return (
    <form className="wf-editor" aria-label={title} onSubmit={submit}
      onKeyDown={(e) => { if (e.key === 'Escape' && !(e.target instanceof HTMLTextAreaElement)) { e.stopPropagation(); e.preventDefault(); onCancel(); } }}>
      <Group title={title}>
        <div className="wf-editor-head">
          <label className="wf-field"><span className="pf-quiet">Name</span>
            <input ref={first} className="pf-input" value={draft.name} maxLength={MAX_NAME} placeholder="e.g. Fix a bug" onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
          <label className="wf-field"><span className="pf-quiet">Description</span>
            <input className="pf-input" value={draft.description} maxLength={MAX_DESCRIPTION} placeholder="What it is for, in one line" onChange={(e) => setDraft({ ...draft, description: e.target.value })} /></label>
          <p className="pf-quiet wf-chain">{chainLine(draft.steps) || 'No steps yet'}</p>
        </div>
      </Group>
      <ol className="wf-step-list">
        {draft.steps.map((s, i) => (
          <li key={i}><StepEditor step={s} index={i} all={draft.steps} problems={shown(i)} onChange={(n) => setStep(i, n)} onMove={(by) => move(i, by)} onRemove={() => remove(i)} /></li>
        ))}
      </ol>
      <Problems list={general} />
      <div className="kb-editor-bar wf-editor-bar">
        <button type="button" className="t-btn outline" disabled={draft.steps.length >= MAX_STEPS} onClick={add}>Add step</button>
        <span className="kb-spacer" />
        <span className="pf-quiet">{problems.length === 0 ? 'Ready to save' : `${problems.length} to fix`}</span>
        <button type="button" className="t-btn outline" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="submit" className="t-btn outline is-primary" disabled={busy || problems.length > 0}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </form>
  );
}

function RunForm({ workflow, folder, onStarted }: { workflow: WorkflowView; folder: string; onStarted(text: string): void }) {
  const [task, setTask] = useState('');
  const [strict, setStrict] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = (e: FormEvent) => {
    e.preventDefault();
    if (!task.trim()) return;
    setBusy(true);
    setError(null);
    call<'start'>({ op: 'start', folder, id: workflow.id, task, ...(strict ? { safety: 'strict' as const } : {}) })
      .then((r) => { setTask(''); onStarted(`Started “${r.run.name}”: ${r.run.steps.length} linked cards on the canvas, ${r.run.steps.filter((s) => s.after.length === 0).map((s) => s.title).join(' and ')} first.`); },
        (err: unknown) => setError(errorText(err)))
      .finally(() => setBusy(false));
  };
  return (
    <form className="wf-run" aria-label={`Run ${workflow.name}`} onSubmit={start}>
      <label className="wf-field"><span className="pf-quiet">Task: every step gets it</span>
        <textarea rows={2} value={task} placeholder="e.g. The reconnect dialog stacks on a flaky network" onChange={(e) => setTask(e.target.value)} /></label>
      <div className="kb-editor-bar">
        <label className="kb-check"><input type="checkbox" checked={strict} onChange={(e) => setStrict(e.target.checked)} /> Strict for every step</label>
        <span className="kb-spacer" />
        <button type="submit" className="t-btn outline is-primary" disabled={busy || task.trim() === ''}>{busy ? 'Starting…' : 'Run'}</button>
      </div>
      {error !== null && <p className="pf-error" role="alert">{error}</p>}
    </form>
  );
}

export function WorkflowsSettings() {
  const [projects, setProjects] = useState<Projects | null>(null);
  const [folder, setFolder] = useState<string | null>(null);
  const [view, setView] = useState<WorkflowProjectView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string | null; draft: WorkflowDraft; title: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [saveProblems, setSaveProblems] = useState<WorkflowProblem[]>([]);
  const [confirming, setConfirming] = useState<string | null>(null);
  const runs = useWorkflowRuns();

  useEffect(() => {
    call<'projects'>({ op: 'projects' }).then((r) => {
      setProjects(r.projects);
      setFolder((f) => f ?? r.projects[0]?.folder ?? null);
    }, (err: unknown) => setError(errorText(err)));
  }, []);
  const load = useCallback((f: string) => call<'list'>({ op: 'list', folder: f }).then((r) => { setView(r.project); setError(null); }, (err: unknown) => setError(errorText(err))), []);
  useEffect(() => {
    if (folder === null) return;
    void load(folder);
    // Read on demand, never on a timer (docs/memory-performance.md): an edit made in git shows when the window comes back.
    const again = () => { if (document.visibilityState === 'visible') void load(folder); };
    window.addEventListener('focus', again);
    return () => window.removeEventListener('focus', again);
  }, [folder, load]);

  const edit = (w: WorkflowView | null, copy = false) => {
    setSaveProblems([]);
    setNotice(null);
    if (w === null) {
      setEditing({ id: null, title: 'New workflow', draft: { name: '', description: '', steps: [blankStep(new Set(), [])] } });
      return;
    }
    const { id, source: _s, file: _f, ...draft } = w;
    setEditing({ id: copy ? null : id, title: copy ? `Copy of ${w.name}` : `Edit ${w.name}`, draft: copy ? { ...draft, name: `${w.name} (copy)` } : draft });
  };
  const save = (draft: WorkflowDraft) => {
    if (!folder || !editing) return;
    setBusy(true);
    call<'save'>({ op: 'save', folder, id: editing.id, workflow: draft }).then((r) => {
      setEditing(null);
      setOpen(r.workflow.id);
      setNotice(`Saved “${r.workflow.name}”${r.workflow.file ? ` to ${r.workflow.file.split('/').slice(-3).join('/')}` : ''}.`);
      void load(folder);
    }, (err: unknown) => setSaveProblems(problemsOf(err))).finally(() => setBusy(false));
  };
  const remove = (w: WorkflowView) => {
    if (!folder) return;
    if (confirming !== w.id) { setConfirming(w.id); return; }
    setConfirming(null);
    call<'delete'>({ op: 'delete', folder, id: w.id }).then(() => {
      setNotice(w.source === 'override' ? `“${w.name}” is the shipped one again.` : `Deleted “${w.name}”.`);
      void load(folder);
    }, (err: unknown) => setNotice(problemsOf(err).map((p) => p.message).join(' ')));
  };

  const mine = runs.filter((r) => !view || r.folder === view.folder || r.folder.startsWith(`${view.folder}/`));
  return (
    <section className="kb wf" aria-label="Workflows">
      <header className="pf-section-head">
        <h3 className="pf-section-title">Workflows</h3>
        <div className="kb-head-acts">
          {projects !== null && projects.length > 0 && (
            <Picker label="Project" value={folder ?? ''} disabled={false} push
              options={projects.map((p) => ({ id: p.folder, label: p.name }))}
              onChange={(f) => { setFolder(f); setOpen(null); setEditing(null); }} />
          )}
          <button type="button" className="t-btn outline" disabled={!view || editing !== null} onClick={() => edit(null)}>New workflow</button>
        </div>
      </header>
      {error !== null && <p className="pf-error" role="alert">{error}</p>}
      {projects !== null && projects.length === 0 && <p className="pf-quiet kb-lead">No projects yet. Workflows belong to a project: put a folder zone on the canvas, or hand work to its orchestrator.</p>}
      {view && (
        <p className="pf-quiet kb-lead">
          {view.kind === 'repo'
            ? <>The project’s own are kept in the repository at <code>.agent-canvas/workflows/</code>, one markdown file each, reviewed in git like code.</>
            : <>The project’s own are kept in the app’s data folder: this folder is not a git repository.</>}
          {' '}Running one puts each step on the canvas as a linked card, left to right; each starts by itself when the steps before it are done. A step never runs above Auto.
        </p>
      )}
      {notice !== null && <p className="pf-quiet kb-notice" role="status">{notice}</p>}
      {editing ? (
        <Editor key={editing.title} initial={editing.draft} title={editing.title} busy={busy} saveProblems={saveProblems} onSave={save} onCancel={() => setEditing(null)} />
      ) : view && (<>
        {mine.length > 0 && (
          <Group title="Runs">
            <ul className="kb-list wf-runs">
              {mine.map((r) => (
                <li key={r.id} className="kb-row wf-run-row" data-run={r.id}>
                  <div className="kb-row-text">
                    <span className="kb-title-line"><span className="kb-title">{r.name}</span><StepDots run={r} />
                      <span className={`wf-state is-${r.status === 'blocked' ? 'bad' : r.status === 'review' ? 'needs' : r.status === 'done' ? 'done' : r.status === 'stopped' ? 'quiet' : 'live'}`}>{r.reason}</span></span>
                    <span className="kb-meta"><span>{r.task}</span><span>{r.by === 'owner' ? 'Started by you' : r.by === 'agent' ? 'Started by the canvas agent' : 'Started by the orchestrator'}</span></span>
                    <ol className="wf-run-steps">
                      {r.steps.map((s) => (
                        <li key={s.id} data-step={s.id}>
                          <i className={`wf-dot is-${toneOf(s.state)}`} aria-hidden="true" />
                          <span className="wf-run-step-title">{s.title}</span>
                          <span className="pf-quiet">{s.state === 'done' || s.state === 'working' ? STEP_STATE_LABEL[s.state] : s.reason}</span>
                          <StepActions run={r} step={s} stop={false} />
                        </li>
                      ))}
                    </ol>
                    <div className="kb-acts">
                      {r.status === 'done' || r.status === 'stopped'
                        ? <button type="button" className="t-btn outline" onClick={() => { runAction({ op: 'dismiss', run: r.id }).catch((err: unknown) => setNotice(errorText(err))); }}>Clear</button>
                        : <button type="button" className="t-btn outline" aria-label={`Stop run: ${r.name}`} onClick={() => { runAction({ op: 'stop', run: r.id }).catch((err: unknown) => setNotice(errorText(err))); }}>Stop run</button>}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </Group>
        )}
        <Group title="Workflows">
          <ul className="kb-list">
            {view.workflows.map((w) => {
              const isOpen = open === w.id;
              return (
                <li key={w.id} className={`kb-row${isOpen ? ' is-open' : ''}`} data-workflow={w.id}>
                  <div className="kb-row-head">
                    <button type="button" className="kb-row-btn" aria-expanded={isOpen} onClick={() => { setOpen(isOpen ? null : w.id); setConfirming(null); }}>
                      <span className="kb-title-line"><span className="kb-title">{w.name}</span><span className="wf-source">{SOURCE[w.source]}</span></span>
                      <span className="kb-meta"><span>{chainLine(w.steps)}</span></span>
                    </button>
                  </div>
                  {isOpen && (
                    <div className="kb-detail">
                      {w.description && <p className="kb-body">{w.description}</p>}
                      <ol className="wf-read-steps">
                        {w.steps.map((s) => (
                          <li key={s.id}>
                            <span className="wf-run-step-title">{s.title}</span>
                            <span className="pf-quiet">
                              {s.after.length === 0 ? 'starts with the run' : `after ${s.after.map((a) => w.steps.find((x) => x.id === a)?.title ?? a).join(' and ')}`}
                              {' · '}{s.provider === 'codex' ? 'Codex' : s.provider === 'claude' ? 'Claude' : s.provider}{s.model ? ` ${s.model}` : ''}{s.effort ? ` · ${s.effort}` : ''}{' · '}{s.safety === 'strict' ? 'Strict' : 'Auto'}
                            </span>
                            {s.review && <span className="wf-look-word"><i aria-hidden="true" />Your look</span>}
                          </li>
                        ))}
                      </ol>
                      {folder && <RunForm workflow={w} folder={folder} onStarted={setNotice} />}
                      <div className="kb-acts">
                        <button type="button" className="t-btn outline" onClick={() => edit(w)}>Edit</button>
                        <button type="button" className="t-btn outline" onClick={() => edit(w, true)}>Duplicate</button>
                        {w.source !== 'builtin' && (
                          <button type="button" className={`t-btn outline kb-delete${confirming === w.id ? ' is-confirming' : ''}`} onClick={() => remove(w)}>
                            {confirming === w.id ? 'Press again to confirm' : w.source === 'override' ? 'Back to shipped' : 'Delete'}</button>
                        )}
                      </div>
                      {w.file && <p className="pf-quiet wf-file"><code>{w.file.split('/').slice(-3).join('/')}</code></p>}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </Group>
        {view.refused.length > 0 && (
          <Group title="Not read">
            <ul className="kb-list">
              {view.refused.map((r) => (
                <li key={r.file} className="kb-row"><div className="kb-row-text">
                  <span className="kb-title-line"><code>{r.file}</code></span>
                  <span className="kb-meta">{r.problems.map((p) => p.message).join(' ')}</span>
                </div></li>
              ))}
            </ul>
          </Group>
        )}
      </>)}
    </section>
  );
}

