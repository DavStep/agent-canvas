import { createPortal } from 'react-dom';
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import type { ProjectChoice } from '../../../shared/projectConversations.ts';
import { AGENT_CONNECTIONS } from '../../../shared/agentConnection.ts';
import { profileId } from '../../../shared/modelPolicy.ts';
import { newSessionBridge } from '../bridge.ts';
import { closeMenu, MenuSurface, openMenuOnArrow } from '../components/Dropdown.tsx';
import { ProviderDot } from '../creature/Creature.tsx';
import type { composerDraft } from './composerDraft.ts';
import { Composer } from './Composer.tsx';

type Kind = 'worker' | 'coordinator';
/** The login a choice runs on: a named profile's account, or the connection. */
const backendName = (c: ProjectChoice) => c.account ?? (c.connection ? AGENT_CONNECTIONS[c.connection] : c.provider === 'claude' ? 'Claude' : 'Codex');
const noop = async () => {};
function ChoiceMenu({ origin, kind, selected, disabled, pick }: {
  origin: string; kind: Kind; selected?: ProjectChoice; disabled?: boolean;
  pick(c: ProjectChoice | undefined, trigger: HTMLButtonElement): void;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<ProjectChoice[]>([]);
  const [error, setError] = useState('');
  const worker = kind === 'worker';
  const label = worker ? 'Assign worker' : 'Switch orchestrator';
  useEffect(() => {
    if (!open) return;
    let live = true;
    setRows([]); setError('');
    newSessionBridge.projectChoices(origin, kind).then(result => { if (live) setRows(result); },
      err => { if (live) setError(String(err)); });
    return () => { live = false; };
  }, [open, origin, kind]);
  useEffect(() => {
    const button = trigger.current;
    if (!open || !rows.length || !button || document.activeElement !== button) return;
    const menu = button.popoverTargetElement;
    const selected = menu?.querySelector<HTMLButtonElement>('button[aria-checked="true"]:enabled');
    (selected ?? menu?.querySelector<HTMLButtonElement>('button:enabled'))?.focus();
  }, [open, rows]);
  return <>
    <button ref={trigger} className="cs-act" type="button" aria-haspopup="menu" aria-expanded={open} popoverTarget={id}
      disabled={disabled} onKeyDown={openMenuOnArrow}>{selected ? `Worker · ${selected.label}` : label} ▾</button>
    <MenuSurface id={id} label={label} className="cs-menu" anchorRef={trigger} filter={false}
      onToggle={e => setOpen(e.newState === 'open')}>
      {() => <>
        {!rows.length && <p className="cs-menu-foot" role="status">{error || 'Checking provider options…'}</p>}
        {worker && selected && <button className="cs-menu-item" role="menuitem" onClick={e => { closeMenu(e.currentTarget); pick(undefined, trigger.current!); }}>Let orchestrator choose</button>}
        {rows.map((c, i) => <button key={c.chat ?? i} className="dropdown-option" role="menuitemradio"
          aria-checked={worker ? !!selected && selected.provider === c.provider && profileId(selected) === profileId(c) : c.chat === origin}
          disabled={!!c.reason && !c.chat} title={c.reason} onClick={e => { closeMenu(e.currentTarget); pick(c, trigger.current!); }}>
          <ProviderDot provider={c.provider} /><span>{c.label}<br/><small>{c.chat && c.main ? 'Main · ' : c.chat ? 'Saved · ' : ''}{backendName(c)}{c.reason && ` · ${c.reason}`}</small></span>
        </button>)}
      </>}
    </MenuSurface>
  </>;
}

function ConversationDraft({ choice, folder, close, opened }: { choice: ProjectChoice; folder: string; close(): void; opened(id: string): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
    dialog.current?.querySelector('textarea')?.focus();
  }, []);
  const profile = profileId(choice);
  return createPortal(<dialog ref={dialog} className="ns project-draft" aria-label="New project conversation" onCancel={close}>
    <div className="ns-panel ns-draft">
      <header className="ns-head"><h2>{choice.label} orchestrator</h2><button type="button" className="cs-act" onClick={close}>Close</button></header>
      <p className="lk-note" title={folder}>{backendName(choice)} · New conversation in {folder.split('/').filter(Boolean).at(-1) ?? folder}</p>
      <Composer draftId={JSON.stringify(['project', folder, choice.connection, profile, choice.agent ?? null])} suggestion="What would you like to work on?" provider={choice.provider}
        name={choice.label} models={[]} model={choice.model} effort={choice.effort} fixedModel={choice.label} modes={[]} mode="" running={false}
        blocked={null} autoFocus onSend={async (text, images, noteId) => {
          const id = await newSessionBridge.projectTask(folder, text, images, profile, noteId, choice.connection, choice.agent);
          if (dialog.current?.open) opened(id);
          return id;
        }} onStop={noop} onModel={noop} onMode={noop} />
    </div>
  </dialog>, document.body);
}

export function ProjectRouting({ origin, editor, folder, disableWorker, onOpen }: {
  editor: ReturnType<typeof composerDraft>; origin: string; folder: string; disableWorker: boolean;
  onOpen(id: string, trigger: HTMLButtonElement, keyboard: boolean): void;
}) {
  const { draft: { worker }, pending } = useSyncExternalStore(editor.subscribe, editor.read);
  const [draft, setDraft] = useState<ProjectChoice>();
  const opener = useRef<HTMLButtonElement | null>(null);
  return <div className="project-routing">
    <ChoiceMenu origin={origin} kind="worker" selected={worker} disabled={disableWorker || pending} pick={worker => editor.edit({ worker })} />
    <ChoiceMenu origin={origin} kind="coordinator" pick={(c, trigger) => {
      if (!c) return;
      if (c.chat) onOpen(c.chat, trigger, false);
      else { opener.current = trigger; setDraft(c); }
    }} />
    {draft && <ConversationDraft folder={folder} choice={draft} close={() => setDraft(undefined)} opened={id => {
      setDraft(undefined);
      if (opener.current?.isConnected) onOpen(id, opener.current, false);
    }} />}
  </div>;
}
