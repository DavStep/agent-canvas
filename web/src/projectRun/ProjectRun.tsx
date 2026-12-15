import { MenuSurface } from '../components/Dropdown.tsx';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { RUN_FILE, targetDetail, type ProjectRunAction, type ProjectRunState, type RunTarget } from '../../../shared/projectRun.ts';
import { errorText } from '../preview/BrowserTab.tsx';
import { TerminalOutput } from '../preview/TerminalOutput.tsx';
import { CardIcon } from '../components/CardIcon.tsx';
import { RunOutput } from './runBoard.tsx';
import { RunPreview } from './RunPreview.tsx';
import './projectRun.css';

const examples = {
  terminal: { name: 'Check', type: 'terminal', command: 'pwd' },
  web: { name: 'Local', type: 'web', command: 'npm run dev', cwd: '.', url: 'http://localhost:5173' },
  url: { name: 'Environment', type: 'url', url: 'http://localhost:3000' },
};
type Draft = { text: string; previous: string | null };
export function ProjectRun({ root, name, header, focusedZone }: { focusedZone?: string; root: string; name: string; header: HTMLElement | null }) {
  const [state, setState] = useState<ProjectRunState | null>(null);
  const [menu, setMenu] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [show, setShow] = useState(false);
  const [logs, setLogs] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const menuId = useId();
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
  // A scope change can move the trigger while its project stays mounted for the exit fade.
  useLayoutEffect(() => {
    const menu = picker.current;
    return () => { if (menu?.matches(':popover-open')) menu.hidePopover(); };
  }, [header]);
  const hideMenu = () => picker.current?.hidePopover();
  const setup = state?.setup;
  const only = setup?.targets.length === 1 ? setup.targets[0] : undefined;
  const runLabel = only ? `Run ${only.name}` : 'Run…';
  const running = state?.results.some(r => r.status === 'running');
  const runDescription = [running && 'A project process is running.', only && 'Right-click or press Down Arrow for targets and setup.'].filter(Boolean).join(' ');
  const result = state?.results.find(r => r.target.id === state.selected);
  const listener = result?.listener;
  const conflict = result?.status === 'conflict';
  const previewing = !!(result?.url && (result.status === 'running' || result.status === 'open') && (!logs || listener));
  const resultLabel = conflict ? 'Port in use' : result?.status === 'open' ? 'Environment' : result?.status;
  const outputVisible = !!(!listener && show && !draft && result && result.target.type !== 'url'
    && (result.target.type === 'terminal' || logs || !result.url || result.status !== 'running'));
  useEffect(() => {
    const bridge = window.canvas;
    if (!bridge?.projectRunOutput) return;
    void bridge.projectRunOutput(root, outputVisible).catch(() => {});
    return () => { if (outputVisible) void bridge.projectRunOutput(root, false).catch(() => {}); };
  }, [root, outputVisible]);
  const focusPanel = () => requestAnimationFrame(() => panel.current?.focus({ preventScroll: true }));
  const close = () => { setDraft(null); hideMenu(); setShow(false); setError(''); runButton.current?.focus({ preventScroll: true }); };
  const act = async (op: ProjectRunAction) => {
    setBusy(true); setError('');
    try {
      await window.canvas!.projectRunAction(root, op);
      hideMenu(); setDraft(null);
      setShow(op.kind !== 'save');
      if (op.kind !== 'save') { if (op.kind !== 'focus' && op.kind !== 'stop') setLogs(false); focusPanel(); }
      else runButton.current?.focus({ preventScroll: true });
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  };
  const start = (target: RunTarget) => { if (setup) void act({ kind: 'start', id: target.id, revision: setup.revision }); };
  const edit = () => {
    setDraft({ text: setup?.text ?? '{\n  "targets": {}\n}\n', previous: setup?.text ?? null });
    hideMenu(); setError('');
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
  const actionRole = previewing ? 'menuitem' : undefined;
  const actions = result && <>
    {!listener && result.status === 'running' && <button type="button" role={actionRole} disabled={busy} data-run-action="stop" data-run-id={result.target.id} onClick={() => void act({ kind: 'stop', id: result.target.id })}>Stop</button>}
    {!listener && result.target.type !== 'url' && setup?.targets.some(t => t.id === result.target.id) && <button type="button" role={actionRole} disabled={busy} title={targetDetail(setup.targets.find(t => t.id === result.target.id)!)} data-run-action="restart" data-run-revision={setup.revision} data-run-id={result.target.id}
      onClick={() => void act({ kind: 'restart', id: result.target.id, revision: setup.revision })}>{result.status === 'failed' ? 'Retry' : 'Restart'}</button>}
    {!listener && result.target.type === 'web' && result.status === 'running' && result.url && <button type="button" role={actionRole} onClick={() => setLogs(!logs)}>{logs ? 'Preview' : 'Output'}</button>}
    {(only || previewing) && <button type="button" role={actionRole} onClick={edit}>Edit run setup…</button>}
  </>;
  return <>
    {header && createPortal(<button type="button" ref={runButton} className="run-trigger"
      aria-label={runLabel} title={runLabel} aria-description={runDescription || undefined} disabled={busy}
      popoverTarget={only ? undefined : menuId} aria-haspopup="menu" aria-expanded={menu} aria-controls={menuId}
      aria-keyshortcuts="ArrowDown" data-run-root={root} data-run-revision={setup?.revision} data-run-action={only && 'start'} data-run-id={only?.id}
      onPointerDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}
      onKeyDown={e => {
        e.stopPropagation();
        if (e.key === 'ArrowDown') { e.preventDefault(); picker.current?.showPopover({ source: e.currentTarget }); }
      }}
      onContextMenu={e => {
        e.preventDefault(); e.stopPropagation();
        e.currentTarget.focus({ preventScroll: true });
        picker.current?.showPopover({ source: e.currentTarget });
      }}
      onClick={only ? () => start(only) : undefined}>
      <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
        <path fill="currentColor" d="M4 2.5 13 8l-9 5.5z"/>
        {running && <circle cx="13.5" cy="2.5" r="2.25" fill="var(--live)"/>}
      </svg>
    </button>, header)}
    <MenuSurface ref={picker} anchorRef={runButton} id={menuId} className="run-menu" data-no-pan data-run-root={root}
      onKeyDownCapture={e => {
        if (e.key !== 'Escape') return;
        e.preventDefault(); e.stopPropagation();
        hideMenu();
        runButton.current?.focus({ preventScroll: true });
      }}
      label={`Run targets for ${name}`} onToggle={e => setMenu(e.newState === 'open')}>
      {() => <>
        {setup?.targets.map(t => {
          const active = state?.results.find(r => r.target.id === t.id && (r.status === 'running' || r.status === 'open'));
          return <button role="menuitem" className="run-target" type="button" key={t.id}
            aria-description={t.type === 'url' ? 'Open environment URL' : t.type === 'web' ? 'Start local web preview' : 'Run in project terminal'} disabled={busy} data-run-action="start" data-run-revision={setup.revision} data-run-id={t.id} onClick={() => start(t)}>
            <span className="run-target-icon"><CardIcon name={t.type === 'url' ? 'globe' : t.type === 'web' ? 'webPreview' : 'command'}/></span>
            <span className="run-target-text"><span className="run-target-title"><strong>{t.name}</strong>
              {active ? <small>{active.status === 'running' ? 'Running' : 'Open'}</small> : setup.defaultId === t.id && <small>Default</small>}</span>
              <code>{targetDetail(t)}</code></span>
          </button>;
        })}
        {!setup?.targets.length && <p>{setup?.error ?? (state ? 'No run targets yet. Add a command or environment URL.' : error || 'Reading project…')}</p>}
        {state?.results.filter(r => !setup?.targets.some(t => t.id === r.target.id)).map(r =>
          <button role="menuitem" type="button" key={r.instance} data-run-action="focus" data-run-id={r.target.id}
            onClick={() => void act({ kind: 'focus', id: r.target.id })}>Show {r.target.name} · {r.status}</button>)}
        {state && <footer><button role="menuitem" type="button" onClick={edit}><CardIcon name="edit"/>Edit run setup…</button></footer>}
      </>}
    </MenuSurface>
    {draft ? <section className="project-run run-editor" data-run-root={root} data-no-pan aria-label="Edit run setup">
      <label><strong>{RUN_FILE}</strong><textarea aria-label="Run configuration JSON" value={draft.text} spellCheck={false} autoFocus
        onChange={e => setDraft({ ...draft, text: e.target.value })}/></label>
      {setup?.error && <p role="status">{setup.error}</p>}
      <p>Use a target’s ID to override it, or set it to null to hide it.{setup?.targets.length ? ' Current IDs: ' + setup.targets.map(t => t.id).join(', ') : ''}</p>
      <div className="run-actions">{(['terminal', 'web', 'url'] as const).map(t => <button type="button" key={t} onClick={() => addExample(t)}>+ {t === 'url' ? 'Environment URL' : t === 'web' ? 'Web command' : 'Terminal'}</button>)}</div>
      <div className="run-actions"><button type="button" disabled={busy} data-run-action="save" onClick={() => void act({ kind: 'save', ...draft })}>Save</button>
        <button type="button" onClick={close}>Cancel</button></div>
    </section> : show && result && (previewing
      ? <RunPreview key={result.instance} root={root} result={result} projectName={name} actions={actions} onHide={close} panelRef={panel} />
      : <RunOutput zone={focusedZone} target={result.target.id}><section className="project-run" ref={panel} tabIndex={-1} data-no-pan data-run-root={root} aria-label={`${result.target.name} result`}>
      <div className="run-actions"><strong>{result.target.name}</strong><span>{resultLabel}{result.exit && ' · ' + result.exit}</span>
        {actions}<button type="button" aria-label="Hide run result" onClick={close}>×</button></div>
      <code className="run-detail">{targetDetail(result.target)}</code>
      {conflict && listener ? <div className="run-conflict" key={result.instance}>
        <p role="status">Port {listener.port} is in use by {listener.name || 'an unknown process'}{listener.pid && ` (${listener.pid})`}</p>
        <div className="run-actions">{setup && (['openAnyway', 'anotherPort'] as const).filter(kind => kind === 'openAnyway' || result.canChangePort).map(kind =>
          <button key={kind} type="button" disabled={busy} data-run-action={kind} data-run-id={result.target.id}
            data-run-revision={setup.revision} data-run-instance={result.instance}
            onClick={() => void act({ kind, id: result.target.id, instance: result.instance, revision: setup.revision })}>
            {kind === 'openAnyway' ? 'Open anyway' : 'Run on another port'}</button>)}</div>
        <details><summary>Show details</summary>
          <p>{listener.cwd ? `Working directory · ${listener.cwd}` : 'The listener’s working directory is unavailable.'}</p>
        </details>
      </div> : <TerminalOutput key={result.instance} output={state?.output || (result.status === 'running' ? 'Waiting for output…' : 'No output.')}/>}
    </section></RunOutput>)}
    {error && (show || menu || draft || state) && <p className="run-error" role="alert">{error}</p>}
  </>;
}
