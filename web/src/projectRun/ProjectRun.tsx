import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { RUN_FILE, targetDetail, type ProjectRunAction, type ProjectRunState, type RunTarget } from '../../../shared/projectRun.ts';
import { errorText } from '../preview/BrowserTab.tsx';
import { TerminalOutput } from '../preview/TerminalOutput.tsx';
import { RunPreview } from './RunPreview.tsx';
import './projectRun.css';

const examples = {
  terminal: { name: 'Check', type: 'terminal', command: 'pwd' },
  web: { name: 'Local', type: 'web', command: 'npm run dev', cwd: '.', url: 'http://localhost:5173' },
  url: { name: 'Environment', type: 'url', url: 'http://localhost:3000' },
};
type Draft = { text: string; previous: string | null };
export function ProjectRun({ root, name, header }: { root: string; name: string; header: HTMLElement | null }) {
  const [state, setState] = useState<ProjectRunState | null>(null);
  const [menu, setMenu] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [show, setShow] = useState(false);
  const [logs, setLogs] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const picker = useRef<HTMLDivElement>(null);
  const runButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let live = true;
    const bridge = window.canvas;
    if (!bridge?.onProjectRun) return;
    const off = bridge.onProjectRun(root, s => { if (live) setState(s); });
    void bridge.projectRunWatch(root, true).catch(e => { if (live) setError(errorText(e)); });
    return () => { live = false; off(); void bridge.projectRunWatch(root, false).catch(() => {}); };
  }, [root]);
  useEffect(() => {
    if (!menu) return;
    picker.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
    const outside = (e: PointerEvent) => {
      if (e.target instanceof Node && !picker.current?.contains(e.target) && !header?.contains(e.target)) setMenu(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [menu, header]);
  const setup = state?.setup;
  const only = setup?.targets.length === 1 ? setup.targets[0] : undefined;
  const result = state?.results.find(r => r.target.id === state.selected);
  const outputVisible = !!(show && !draft && result && result.target.type !== 'url'
    && (result.target.type === 'terminal' || logs || !result.url || result.status !== 'running'));
  useEffect(() => {
    const bridge = window.canvas;
    if (!bridge?.projectRunOutput) return;
    void bridge.projectRunOutput(root, outputVisible).catch(() => {});
    return () => { if (outputVisible) void bridge.projectRunOutput(root, false).catch(() => {}); };
  }, [root, outputVisible]);
  const focusPanel = () => requestAnimationFrame(() => panel.current?.focus({ preventScroll: true }));
  const close = () => { setDraft(null); setMenu(false); setShow(false); setError(''); runButton.current?.focus({ preventScroll: true }); };
  const act = async (op: ProjectRunAction) => {
    setBusy(true); setError('');
    try {
      await window.canvas!.projectRunAction(root, op);
      setMenu(false); setDraft(null);
      setShow(op.kind !== 'save');
      if (op.kind !== 'save') { if (op.kind !== 'focus' && op.kind !== 'stop') setLogs(false); focusPanel(); }
      else runButton.current?.focus({ preventScroll: true });
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  };
  const start = (target: RunTarget) => { if (setup) void act({ kind: 'start', id: target.id, revision: setup.revision }); };
  const edit = () => {
    setDraft({ text: setup?.text ?? '{\n  "targets": {}\n}\n', previous: setup?.text ?? null });
    setMenu(false); setError('');
  };
  const addExample = (type: keyof typeof examples) => {
    try {
      const data = JSON.parse(draft!.text);
      if (!data.targets || Array.isArray(data.targets) || typeof data.targets !== 'object') throw new Error('Add a targets object first.');
      let id: string = type;
      for (let i = 2; Object.hasOwn(data.targets, id); i++) id = type + i;
      data.targets[id] = examples[type];
      setDraft({ ...draft!, text: JSON.stringify(data, null, 2) + '\n' }); setError('');
    } catch (e) { setError(errorText(e)); }
  };
  return <>
    {header && createPortal(<span className="run-buttons" data-run-root={root}
      onPointerDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
      <button ref={runButton} type="button" className="zone-tidy" aria-label={`Run ${name}`}
        title={only ? `${only.name} · ${targetDetail(only)}` : 'Run project'} disabled={busy}
        aria-expanded={only ? undefined : menu} data-run-revision={setup?.revision} data-run-action={only && 'start'} data-run-id={only?.id}
        onClick={() => only ? start(only) : setMenu(!menu)}>
        <svg className="i" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="m5 3 8 5-8 5z"/></svg>
      </button>
      {only && <button type="button" className="zone-tidy run-options" title="Run targets and setup" aria-label={`Run options for ${name}`}
        aria-expanded={menu} onClick={() => setMenu(!menu)}>⌄</button>}
    </span>, header)}
    {menu && <div ref={picker} className="run-menu" data-no-pan data-run-root={root} role="dialog" aria-label={`Run targets for ${name}`}
      onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); setMenu(false); runButton.current?.focus(); } }}>
      {setup?.targets.map(t => <button type="button" key={t.id} disabled={busy} data-run-action="start" data-run-revision={setup?.revision} data-run-id={t.id} onClick={() => start(t)}>
        <strong>{t.name}{setup.defaultId === t.id && <small> · default</small>}</strong><code>{targetDetail(t)}</code></button>)}
      {!setup?.targets.length && <p>{setup?.error ?? (state ? 'No run targets yet. Add a command or environment URL.' : error || 'Reading project…')}</p>}
      {state && <button type="button" onClick={edit}>Edit run setup…</button>}
      {state?.results.filter(r => !setup?.targets.some(t => t.id === r.target.id)).map(r =>
        <button type="button" key={r.instance} data-run-action="focus" data-run-id={r.target.id}
          onClick={() => void act({ kind: 'focus', id: r.target.id })}>Show {r.target.name} · {r.status}</button>)}
    </div>}
    {draft ? <section className="project-run run-editor" data-run-root={root} data-no-pan aria-label="Edit run setup">
      <label><strong>{RUN_FILE}</strong><textarea aria-label="Run configuration JSON" value={draft.text} spellCheck={false} autoFocus
        onChange={e => setDraft({ ...draft, text: e.target.value })}/></label>
      {setup?.error && <p role="status">{setup.error}</p>}
      <p>Use a target’s ID to override it, or set it to null to hide it.{setup?.targets.length ? ' Current IDs: ' + setup.targets.map(t => t.id).join(', ') : ''}</p>
      <div className="run-actions">{(['terminal', 'web', 'url'] as const).map(t => <button type="button" key={t} onClick={() => addExample(t)}>+ {t === 'url' ? 'Environment URL' : t === 'web' ? 'Web command' : 'Terminal'}</button>)}</div>
      <div className="run-actions"><button type="button" disabled={busy} data-run-action="save" onClick={() => void act({ kind: 'save', ...draft })}>Save</button>
        <button type="button" onClick={close}>Cancel</button></div>
    </section> : show && result && <section className="project-run" ref={panel} tabIndex={-1} data-no-pan data-run-root={root} aria-label={`${result.target.name} result`}>
      <div className="run-actions"><strong>{result.target.name}</strong><span>{result.status === 'open' ? 'Environment' : result.status}{result.exit && ' · ' + result.exit}</span>
        {result.status === 'running' && <button type="button" disabled={busy} data-run-action="stop" data-run-id={result.target.id} onClick={() => void act({ kind: 'stop', id: result.target.id })}>Stop</button>}
        {result.target.type !== 'url' && setup?.targets.some(t => t.id === result.target.id) && <button type="button" disabled={busy} title={targetDetail(setup.targets.find(t => t.id === result.target.id)!)} data-run-action="restart" data-run-revision={setup.revision} data-run-id={result.target.id}
          onClick={() => void act({ kind: 'restart', id: result.target.id, revision: setup.revision })}>{result.status === 'failed' ? 'Retry' : 'Restart'}</button>}
        {result.target.type === 'web' && result.status === 'running' && result.url && <button type="button" onClick={() => setLogs(!logs)}>{logs ? 'Preview' : 'Output'}</button>}
        <button type="button" aria-label="Hide run result" onClick={close}>×</button></div>
      <code className="run-detail">{targetDetail(result.target)}</code>
      {result.url && (result.status === 'running' || result.status === 'open') && !logs
        ? <RunPreview key={result.instance} root={root} result={result}/>
        : <TerminalOutput key={result.instance} output={state?.output || (result.status === 'running' ? 'Waiting for output…' : 'No output.')}/>}
    </section>}
    {error && (show || menu || draft || state) && <p className="run-error" role="alert">{error}</p>}
  </>;
}
