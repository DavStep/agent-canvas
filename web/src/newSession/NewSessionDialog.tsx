import type { StartDraft } from './launches.tsx';
import { Dropdown } from '../components/Dropdown.tsx';
// "New session": Claude, Codex or an ACP agent from Settings, a folder (a zone's, or one chosen), a model, a permission mode
// and the first message, with any images or files pasted, dropped or attached. Start sends it; the card appears in the folder's zone and its chat opens.
// A native modal <dialog>, mounted only while open, so the browser preview hides under it.
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { loginLabel, routedAccount, signedOut, type AccountsView } from '../../../shared/account.ts';
import { adapterPairs, showsInOwnerPicker, showsInNewSession } from '../../../shared/acp.ts';
import type { ProviderOptions } from '../../../shared/bridge.ts';
import type { Layout, SessionView, ZoneLayout } from '../../../shared/types.ts';
import { newSessionBridge } from '../bridge.ts';
import { AUTO_EFFORT, effortChoices, visibleModels } from '../../../shared/settings.ts';
import { composerKey, ThinkingIcon } from '../chat/Composer.tsx';
import { useComposerDictation } from '../chat/useComposerDictation.tsx';
import { ComposerGlow } from '../chat/ComposerGlow.tsx';
import { Creature } from '../creature/Creature.tsx';
import { creatureOf } from '../creature/generate.ts';
import { useSettings } from '../settings.ts';
import { AttachButton, FileStrip, ImageStrip, useAttachments } from '../chat/images.tsx';
import { zoneHue, ZoneMark } from '../components/ZoneMark.tsx';
import { useClosing } from '../useClosing.ts';
import { errorText } from '../preview/BrowserTab.tsx';
import { candidateFolders, canStart, choiceOf, chooseModel, chooseMode, chooseSafety, folderChoices, liveFolder, projectFolder, zoneOfFolder, fromChoice, initialForm, ownerDraft, startRequest, switchProvider, withOptions, type NewSessionForm, type ProviderChoice } from './form.ts';
import { Picker } from '../chat/Picker.tsx';
import { PermissionsPicker } from '../safety/PermissionsPicker.tsx';
import { namedModels } from '../../../shared/modelLabel.ts';

/** `missing`: why it cannot be chosen (an ACP agent not installed), else null. */
const PROVIDERS: { id: ProviderChoice; name: string; missing: string | null }[] = [{ id: 'claude', name: 'Claude', missing: null }, { id: 'codex', name: 'Codex', missing: null }];
const CHOOSE = '\u0000choose';
const ORCHESTRATOR = '\u0000orchestrator';

export interface NewSessionDialogProps {
  accounts?: AccountsView | null;
  sessions: SessionView[];
  layout: Layout;
  /** The folder to start in, or null for the most recent project. */
  cwd: string | null;
  /** The project the dialog was opened from (a zone's "+", or ⌘N inside it): the session starts in
      its folder, and the project picker stays hidden while that folder is there. */
  project?: ZoneLayout | null;
  /** Where projects' orchestrators work: a project's own folder. */
  projectFolders?: readonly string[];
  after?: { id: string; name: string };
  onClose(): void;
  /** The new card's id: the page opens its chat. */
  onStarted(cardId: string): void;
  onLaunch?(submission: StartDraft): void;
  retry?: StartDraft;
}

export function NewSessionDialog({ accounts = null, sessions, layout, cwd: given, project = null, projectFolders = [], after, onClose, onStarted, onLaunch, retry }: NewSessionDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const cwd = (project ? projectFolder(project, sessions, { projectFolders }) : null) ?? given;
  const [picked, setPicked] = useState<string[]>(() => (cwd !== null && !project ? [cwd] : []));
  // Folders known to be gone from disk (a removed temporary checkout, a deleted project): never offered.
  const [missingFolders, setMissingFolders] = useState<ReadonlySet<string>>(() => new Set());
  const choices = folderChoices(sessions, layout, picked, { projectFolders, gone: missingFolders });
  const [form, setForm] = useState<NewSessionForm>(() => retry?.form ?? initialForm('claude', cwd ?? choices.find((c) => c.kind === 'folder')?.path ?? null));
  const [options, setOptions] = useState<{ choice: ProviderChoice; binding?: string | null; value: ProviderOptions } | null>(null);
  const [optionsError, setOptionsError] = useState<Partial<Record<ProviderChoice, string>>>({});
  const [optionsAttempt, retryOptions] = useState(0);
  const [starting, setStarting] = useState(false);
  // Opens on the project orchestrator, unless this session is queued after another (the orchestrator is not offered then).
  const [orchestrate, setOrchestrate] = useState(!after && !retry);
  const [error, setError] = useState<string | null>(null);
  const dictation = useComposerDictation({
    field, onText: text => setForm(f => ({ ...f, text })), onError: setError, disabled: starting, showUnavailable: true,
  });
  const attach = useAttachments(starting, retry && { images: retry.request.images, files: retry.files });
  const choice = choiceOf(form);
  const [pin, setPin] = useState<string | null>(retry ? retry.request.loginBinding ?? null : accounts?.claude.loginBinding ?? null);
  const [invalid, setInvalid] = useState(false);
  const settings = useSettings();

  // Look the offered folders up on disk once, and move off one that no longer exists to the same
  // zone's folder that does, so Start never meets a missing folder. A zone with none left asks for
  // a folder rather than quietly starting in another project.
  useEffect(() => {
    const paths = candidateFolders(sessions, layout, [cwd, ...projectFolders]);
    if (!paths.length) return;
    let live = true;
    newSessionBridge.existingFolders(paths).then((found) => {
      if (!live) return;
      const there = new Set(found);
      const missing = new Set(paths.filter((p) => !there.has(p)));
      if (!missing.size) return;
      setMissingFolders(missing);
      const src = { projectFolders, gone: missing };
      const fallback = folderChoices(sessions, layout, [], src).find((c) => c.kind === 'folder')?.path ?? null;
      setPicked((ps) => ps.flatMap((p) => { const l = liveFolder(p, sessions, layout, src); return l ? [l] : []; }));
      setForm((f) => f.cwd !== null && missing.has(f.cwd)
        ? { ...f, cwd: liveFolder(f.cwd, sessions, layout, src) ?? (cwd === null ? fallback : null) } : f);
    }).catch(() => {});
    return () => { live = false; };
    // Once per opening: the dialog is mounted only while open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The ACP agents in Settings join Claude and Codex; one whose command is not on this Mac is
  // listed, but cannot be chosen, and says why.
  const seenProfiles = new Set<string>();
  const agents = (settings?.acpAgents ?? []).filter(a => {
    const route = accounts?.adapterRoutes?.[a.id];
    if (!showsInNewSession(a) && !(showsInOwnerPicker(a) && route?.profileId)) return false;
    // A verified named home and the same executable identify an alias. Keep every
    // persisted id addressable by saved sessions and the Settings editor.
    if (!a.path || !route?.profileId) return true;
    const key = JSON.stringify([route.provider, route.profileId, a.path]);
    if (seenProfiles.has(key)) return false;
    seenProfiles.add(key);
    return true;
  });
  const accountFor = (key: ProviderChoice) => key === 'claude' || key === 'codex' ? accounts?.[key]
    : routedAccount(accounts, accounts?.adapterRoutes?.[key.slice(4)]);
  const starters = [...PROVIDERS, ...agents.map((a) => ({ id: `acp:${a.id}`, name: a.name, missing: a.path === null ? `${a.name} is not installed: \`${a.command}\` was not found` : null }))]
    .filter(p => !signedOut(accountFor(p.id)));
  const selected = starters.find(p => p.id === choice);
  const binding = accountFor(choice)?.loginBinding;
  const changed = !selected || (!!pin && !!binding && pin !== binding);
  const usable = !invalid && !changed && !selected?.missing;
  const name = usable ? selected!.name : 'the agent';
  const current = usable && options?.choice === choice && options.binding === binding ? options.value : null;
  const inheritModel = form.provider === 'acp' && current?.model === null;
  const models = current ? namedModels(form.provider, visibleModels(current.models,
    form.provider === 'acp' || settings?.modelCatalog ? null : settings?.shownModels[form.provider], form.model)) : [];
  const thinking = effortChoices(current?.models.find((m) => m.id === form.model));
  useEffect(() => {
    if (changed) {
      setInvalid(true);
      setForm(f => f.safety === 'turbo' ? chooseSafety(f, null, 'auto') : f);
    }
    else if (!invalid && !pin && binding) setPin(binding);
  }, [changed, invalid, pin, binding]);

  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
    field.current?.focus();
  }, []);

  // Query the selected login again on each visit. An older request cannot populate a newer draft.
  useEffect(() => {
    if (orchestrate || !usable) return;
    let active = true;
    setOptions(null);
    const { provider, agent } = fromChoice(choice);
    newSessionBridge.options(provider, agent ?? undefined).then(value => {
      if (!active) return;
      setOptions({ choice, binding, value });
      setOptionsError(all => ({ ...all, [choice]: undefined }));
      setForm(f => {
        if (choice !== choiceOf(f)) return f;
        const model = value.models.find(m => m.id === f.model);
        const stale = !model || (f.effort !== null && !model.efforts?.includes(f.effort));
        return withOptions(stale ? { ...f, model: null, effort: null } : f, choice, value);
      });
    }, (err: unknown) => { if (active) setOptionsError(all => ({ ...all, [choice]: errorText(err) })); });
    return () => { active = false; };
  }, [choice, binding, orchestrate, usable, optionsAttempt, settings?.modelCatalog]);

  // Closing never waits for a start: one still on its way carries on, and its card appears with
  // the next snapshot, but its chat is not opened (nor its error shown) once the dialog is gone.
  const gone = useRef(false);
  // Set again on every mount: StrictMode mounts, cleans up and mounts again in development.
  useEffect(() => {
    gone.current = false;
    return () => { gone.current = true; };
  }, []);
  const exit = useClosing(onClose);
  const close = () => { gone.current = true; dictation.stop(); exit.close(); };

  const chooseProvider = (next: ProviderChoice) => {
    setOrchestrate(false);
    setInvalid(false);
    setPin(accountFor(next)?.loginBinding ?? null);
    setError(null);
    if (next === choice && usable && current) return;
    if (next === choice && optionsError[next]) retryOptions(n => n + 1);
    setOptions(null);
    setOptionsError((all) => ({ ...all, [next]: undefined }));
    setForm((f) => switchProvider(f, next, null));
  };

  const chooseFolder = (value: string) => {
    setError(null);
    if (value !== CHOOSE) { setForm((f) => ({ ...f, cwd: value })); return; }
    newSessionBridge.pickFolder().then((path) => {
      if (path === null) return;
      setPicked((p) => [path, ...p.filter((x) => x !== path)]);
      setForm((f) => ({ ...f, cwd: path }));
    }, (err: unknown) => setError(errorText(err)));
  };

  const draft = ownerDraft(form, current, settings?.newChatSafety);
  const needsSettings = !orchestrate && !settings && !form.pickedSafety;
  const [verified, setVerified] = useState(!retry?.unconfirmed);
  const ready = verified && !attach.reading && !needsSettings && (orchestrate || (current !== null && !draft.error))
    && canStart(form, starting, attach.images, attach.files);
  const submitted = useRef(false);
  const start = () => {
    if (!ready || submitted.current || gone.current) return;
    submitted.current = true;
    dictation.stop();
    setStarting(true);
    setError(null);
    const req = startRequest(draft.form, current, attach.images, attach.files);
    if (pin || binding) req.loginBinding = pin ?? binding;
    if (!orchestrate && onLaunch) {
      const agent = agents.find(a => a.id === req.agent);
      onLaunch({ request: req, form: draft.form, files: attach.files, after,
        acp: agent && { id: agent.id, name: agent.name, icon: agent.icon } });
      return;
    }
    const request = orchestrate ? newSessionBridge.projectTask(req.cwd, req.text, req.images) : newSessionBridge.start(req, after?.id);
    request.then(
      (cardId) => { if (!gone.current) { setStarting(false); onStarted(cardId); } },
      (err: unknown) => { if (!gone.current) { submitted.current = false; setStarting(false); setError(errorText(err)); } },
    );
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (composerKey({ key: e.key, shiftKey: e.shiftKey, isComposing: e.nativeEvent.isComposing, keyCode: e.keyCode }) === 'send') {
      e.preventDefault();
      start();
    }
  };

  const folder = choices.find((c) => c.path === form.cwd) ?? null;
  // Opened inside a project whose folder is there: the session starts in it, with nothing to pick.
  const inProject = project !== null && form.cwd !== null && zoneOfFolder(form.cwd, layout)?.id === project.id;

  // The agents, in order: the orchestrator first (unless queued), then each provider and ACP agent.
  const rows = [
    ...(after ? [] : [{ id: ORCHESTRATOR, name: 'Orchestrator', missing: null as string | null, portrait: { provider: 'orchestrator' as const } }]),
    ...starters.map(p => {
      const { provider, agent } = fromChoice(p.id);
      return { ...p, id: p.id as string, portrait: creatureOf({ provider, acp: agents.find(a => a.id === agent) }) };
    }),
  ];
  const on = orchestrate ? ORCHESTRATOR : usable ? choice : null;
  const shown = rows.find(r => r.id === on) ?? null;
  const pick = (id: string) => {
    if (id === ORCHESTRATOR) {
      setError(null);
      setOrchestrate(true);
      setForm(f => f.safety === 'turbo' ? chooseSafety(f, current, 'auto') : f);
    } else chooseProvider(id as ProviderChoice);
  };
  // A radio group is one tab stop: the chosen agent (or the first that can be chosen), and the arrows move and choose.
  const tabStop = shown?.id ?? rows.find(r => r.missing === null)?.id;
  const onAgentKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const open = rows.filter(r => r.missing === null);
    const at = open.findIndex(r => r.id === (on ?? tabStop));
    const step = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0;
    const to = step ? open[(at + step + open.length) % open.length] : e.key === 'Home' ? open[0] : e.key === 'End' ? open.at(-1) : undefined;
    if (!to) return;
    e.preventDefault();
    pick(to.id);
    e.currentTarget.querySelector<HTMLButtonElement>(`[data-agent="${CSS.escape(to.id)}"]`)?.focus();
  };
  // Only a reason the agent cannot start is said here; the plan and organisation stay in the agent row's tooltip.
  const blocked = orchestrate || usable ? null
    : starters.some(p => !p.missing) ? 'Choose a connected profile to start this session.' : 'Connect a profile in Settings → Account to start a session.';
  const note = error ?? attach.error ?? (orchestrate ? null : optionsError[choice]) ?? blocked
    ?? (needsSettings ? 'Waiting for your defaults. You can choose permissions for this chat now.' : orchestrate ? null : draft.error ?? null);

  return (
    <dialog
      ref={dialog}
      className={`ns${exit.closing ? ' is-closing' : ''}`}
      aria-labelledby="ns-title"
      // Esc closes, even while a start is on its way.
      onCancel={(e) => { e.preventDefault(); close(); }}
      // A press on the backdrop (the dialog element itself, outside its panel) closes too.
      onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}
    >
      <div className="ns-panel ns-sheet">
        <nav className="ns-nav" aria-label="Agents">
          <div className="ns-me">
            <span className="ns-me-mark" aria-hidden="true"><Creature {...(shown?.portrait ?? { provider: 'orchestrator' })} state="idle" size={40} /></span>
            <div className="ns-who">
              <h2 id="ns-title">New session</h2>
              <p className="pf-quiet">{after ? <>The first message will run after “{after.name}” finishes.</> : 'Pick an agent, then say what to do.'}</p>
            </div>
          </div>
          <div className="ns-agents" role="radiogroup" aria-label="Start with" onKeyDown={onAgentKey}>
            {rows.map(r => {
              const isOn = r.id === on;
              const account = r.id === ORCHESTRATOR ? undefined : accountFor(r.id as ProviderChoice);
              const detail = !accounts || r.id === ORCHESTRATOR ? '' :
                r.id === 'codex' || r.id === 'claude' ? 'This Mac · ' + loginLabel(account) :
                  account ? loginLabel(account) : '';
              const title = r.missing ?? (r.id === ORCHESTRATOR ? undefined
                : [detail, account?.plan, account?.organization].filter(Boolean).join(' · ') || undefined);
              return (
                <button key={r.id} type="button" role="radio" aria-label={r.name} aria-description={detail || undefined} aria-checked={isOn} data-agent={r.id} disabled={r.missing !== null} title={title}
                  tabIndex={r.id === tabStop ? 0 : -1} className={`ns-agent${isOn ? ' is-on' : ''}${r.missing ? ' is-missing' : ''}`} onClick={() => pick(r.id)}>
                  <span className="ns-agent-mark" aria-hidden="true"><Creature {...r.portrait} state="idle" size={24} /></span>
                  <span className="ns-agent-name">{r.name}{detail && <small>{detail}</small>}</span>
                  {r.missing !== null && <span className="ns-seg-note">Not installed</span>}
                </button>
              );
            })}
          </div>
        </nav>

        <div className="ns-main">
          <header className="ns-bar">
            <h3 className="ns-intro-title">{shown?.name ?? 'Choose an agent'}</h3>
            {!inProject && <Dropdown className="ns-folder" label="Project" title={form.cwd ?? 'Choose a project'} value={form.cwd ?? ''}
              display={folder?.label ?? form.cwd ?? 'Choose a project'} onChange={chooseFolder} filter="Filter projects…"
              options={choices.map(c => ({
                id: c.path ?? CHOOSE, label: c.label,
                icon: c.kind === 'folder' && <span style={{ '--zone-hue': zoneHue({ color: c.color, hueIndex: c.hueIndex ?? 6 }) } as CSSProperties}>
                  <ZoneMark icon={c.icon} />
                </span>,
              }))} />}
            <button type="button" className="icon-btn" aria-label="Cancel" title="Cancel (Esc)" onClick={close}>
              <svg className="i" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" /></svg>
            </button>
          </header>

          <div className={`composer ns-composer${dictation.listening ? ' is-listening' : ''}`} onDragOver={attach.onDragOver} onDrop={attach.onDrop}>
            <ComposerGlow active={dictation.listening} />
            {dictation.listening && <p className="cp-status is-live" role="status"><span className="cp-dot" />Listening</p>}
            <ImageStrip images={attach.images} label="Images to send" onRemove={attach.remove} />
            <FileStrip files={attach.files} label="Files to send" onRemove={attach.removeFile} />
            <textarea
              ref={field}
              className="cp-field"
              rows={4}
              value={form.text}
              placeholder={orchestrate ? 'What should the project orchestrator coordinate?' : `What should ${name} do?`}
              aria-label="First message"
              onChange={e => dictation.edit(e.target.value)}
              onKeyDown={onKeyDown}
              onPaste={attach.onPaste}
            />
            {retry?.unconfirmed && <label className="cp-error"><input type="checkbox" checked={verified} onChange={e => setVerified(e.target.checked)} />
              {' '}I checked the project and confirmed the previous request did not start.</label>}
            {note !== null && <p className="cp-error" role={note === blocked ? 'status' : 'alert'}>{note}</p>}
            <div className="cp-bar">
              <AttachButton disabled={starting || attach.full} onClick={attach.pick} />
              {attach.pickerInput}
              {/* Always the same three chips for every agent, on the row with attach, the microphone and Start: model, thinking, permissions. */}
              {!orchestrate && (current && models.length > 0
                ? <Picker label="Model" value={form.model ?? ''} options={inheritModel ? [{ id: '', label: 'Provider default' }, ...models] : models}
                  disabled={starting} onChange={model => setForm(f => model ? chooseModel(f, current, model) : { ...f, model: null, effort: null })} />
                : <Picker label="Model" value="" options={[]} display={current ? 'Provider default' : 'Model'} disabled onChange={() => {}} />)}
              {!orchestrate && (thinking.length > 0
                ? <Picker label="Thinking" icon={<ThinkingIcon />} value={form.effort ?? AUTO_EFFORT} options={thinking} disabled={starting}
                  onChange={(effort) => setForm((f) => ({ ...f, effort: effort === AUTO_EFFORT ? null : effort }))} />
                : <Picker label="Thinking" icon={<ThinkingIcon />} value="" options={[]} display="Default" disabled
                  title={current ? 'This model has no thinking levels to choose' : 'Thinking'} onChange={() => {}} />)}
              {!orchestrate && <PermissionsPicker key={choice + binding} compact adapter={adapterPairs(agents.find(a => a.id === form.agent))} provider={form.provider} modes={current?.modes ?? []} mode={draft.form.mode}
                inheritAgentMode={form.provider === 'acp' ? () => setForm(f => ({ ...f, mode: null })) : undefined}
                level={draft.form.safety} own={current?.mode} disabled={starting || !usable}
                onSafety={level => { setError(null); setForm(f => chooseSafety(f, current, level)); }}
                onMode={mode => setForm(f => chooseMode(f, current, mode))} />}
              <div className="cp-end">
                {dictation.button}
                <button type="button" className={`t-btn ns-start${ready ? ' is-ready' : ''}`} disabled={!ready} onClick={start}
                  title="Enter to submit · Shift+Enter for a new line">
                  {after ? (starting ? 'Queuing…' : 'Queue session') : orchestrate ? (starting ? 'Sending…' : 'Send to orchestrator') : (starting ? 'Starting…' : 'Start')}
                  <svg className="i" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M13 4v5H3m4-4L3 9l4 4" /></svg>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </dialog>
  );
}
