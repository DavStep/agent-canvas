import { useEffect, useId, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import type { ProjectChoice } from '../../../shared/projectConversations.ts';
import { AGENT_CONNECTIONS, type BackendChoice, type BackendKey } from '../../../shared/agentConnection.ts';
import type { AccountsView } from '../../../shared/account.ts';
import { BackendRows, useBackendChoices } from '../agent/SwitchBackends.tsx';
import { profileId } from '../../../shared/modelPolicy.ts';
import { newSessionBridge } from '../bridge.ts';
import { closeMenu, MenuSurface, openMenuOnArrow } from '../components/Dropdown.tsx';
import { ProviderDot } from '../creature/Creature.tsx';
import type { composerDraft } from './composerDraft.ts';
import { Composer } from './Composer.tsx';

type Kind = 'worker' | 'coordinator';
/** The login a choice runs on: a named profile's account, or the connection. */
export const backendName = (c: ProjectChoice) => c.account ?? (c.connection ? AGENT_CONNECTIONS[c.connection] : c.provider === 'claude' ? 'Claude' : 'Codex');
const noop = async () => {};

const SwapIcon = () => (
  <svg className="i" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 5.5h10M10 3l2.5 2.5L10 8M13.5 10.5h-10M6 8l-2.5 2.5L6 13" /></svg>
);
const WORKER_TIP = 'Which model does the work for your next message. Auto lets the orchestrator choose.';

/** What each menu last listed, so reopening it shows those rows at once while they are read again. */
const lastChoices = new Map<string, ProjectChoice[]>();
const LAST_CHOICES_KEPT = 16;

/** The provider options of one kind, read each time the menu opens (each needs a status check). */
function useChoices(open: boolean, origin: string, kind: Kind) {
  const [rows, setRows] = useState<ProjectChoice[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    let live = true;
    const key = `${kind}\n${origin}`;
    setRows(lastChoices.get(key) ?? []); setError('');
    newSessionBridge.projectChoices(origin, kind).then(result => {
      lastChoices.delete(key);
      lastChoices.set(key, result);
      if (lastChoices.size > LAST_CHOICES_KEPT) lastChoices.delete(lastChoices.keys().next().value!);
      if (live) setRows(result);
    }, err => {
      // Rows that could not be confirmed are not offered as if they were current.
      lastChoices.delete(key);
      if (live) { setRows([]); setError(String(err)); }
    });
    return () => { live = false; };
  }, [open, origin, kind]);
  return { rows, error };
}

/** Keyboard opening lands on the checked row once the rows arrive. */
function useFocusChecked(trigger: RefObject<HTMLButtonElement | null>, open: boolean, rows: ProjectChoice[]) {
  useEffect(() => {
    const button = trigger.current;
    if (!open || !rows.length || !button || document.activeElement !== button) return;
    const menu = button.popoverTargetElement;
    const selected = menu?.querySelector<HTMLButtonElement>('button[aria-checked="true"]:enabled');
    (selected ?? menu?.querySelector<HTMLButtonElement>('button:enabled'))?.focus();
  }, [open, rows]);
}

function ChoiceRows({ rows, error, checked, pick }: {
  rows: ProjectChoice[]; error: string; checked(c: ProjectChoice): boolean; pick(c: ProjectChoice, row: HTMLButtonElement): void;
}) {
  return <>
    {!rows.length && <p className="cs-menu-foot" role="status">{error || 'Checking provider options…'}</p>}
    {rows.map((c, i) => <button key={c.chat ?? i} className="dropdown-option" role="menuitemradio" aria-checked={checked(c)}
      disabled={!!c.reason && !c.chat} title={c.reason} onClick={e => { closeMenu(e.currentTarget); pick(c, e.currentTarget); }}>
      <ProviderDot provider={c.provider} /><span>{c.label}<br/><small>{c.chat && c.main ? 'Main · ' : c.chat ? 'Saved · ' : ''}{backendName(c)}{c.reason && ` · ${c.reason}`}</small></span>
    </button>)}
  </>;
}

/** The composer's "Worker" picker: the model the orchestrator gives the next message to. */
export function WorkerPicker({ editor, origin, disabled }: { editor: ReturnType<typeof composerDraft>; origin: string; disabled: boolean }) {
  const { draft: { worker: selected }, pending } = useSyncExternalStore(editor.subscribe, editor.read);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const { rows, error } = useChoices(open, origin, 'worker');
  useFocusChecked(trigger, open, rows);
  const off = disabled || pending;
  return <>
    <button ref={trigger} className={`dropdown-trigger picker${off ? ' is-disabled' : ''}`} type="button" aria-haspopup="menu" aria-expanded={open}
      popoverTarget={id} disabled={off} title={WORKER_TIP} aria-label={`Worker: ${selected?.label ?? 'Auto'}`} onKeyDown={openMenuOnArrow}>
      <span className="picker-category">Worker</span><span className="dropdown-value">{selected?.label ?? 'Auto'}</span>
      <svg className="dropdown-chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5l3-3"/></svg>
    </button>
    <MenuSurface id={id} label="Worker for the next message" className="cs-menu" anchorRef={trigger} filter={false}
      onToggle={e => setOpen(e.newState === 'open')}>
      {() => <>
        <p className="cs-menu-foot cs-meta">{WORKER_TIP}</p>
        <button className="dropdown-option" role="menuitemradio" aria-checked={!selected}
          onClick={e => { closeMenu(e.currentTarget); editor.edit({ worker: undefined }); }}>
          <span>Auto<br/><small>The orchestrator chooses</small></span>
        </button>
        <ChoiceRows rows={rows} error={error} checked={c => !!selected && selected.provider === c.provider && profileId(selected) === profileId(c)}
          pick={worker => editor.edit({ worker })} />
      </>}
    </MenuSurface>
  </>;
}

/** A choice with no conversation yet, open in the chat in place of the current one: an empty thread
    whose first message starts that orchestrator's conversation. */
export function DraftConversation({ choice, folder, opened }: { choice: ProjectChoice; folder: string; opened(id: string): void }) {
  const profile = profileId(choice);
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  return <>
    <div className="thread" aria-label="Conversation" role="log">
      <div className="thread-col">
        <div className="t-empty"><p>New conversation with {choice.label} on {backendName(choice)}. Your first message starts it.</p></div>
      </div>
    </div>
    <Composer draftId={JSON.stringify(['project', folder, choice.connection, profile, choice.agent ?? null])} suggestion="What would you like to work on?" provider={choice.provider}
      name={`the ${choice.label} orchestrator`} models={[]} model={choice.model} effort={choice.effort} fixedModel={{ model: choice.model, effort: choice.effort }} modes={[]} mode="" running={false}
      blocked={null} autoFocus onSend={async (text, images, noteId) => {
        const id = await newSessionBridge.projectTask(folder, text, images, profile, noteId, choice.connection, choice.agent);
        if (live.current) opened(id);
        return id;
      }} onStop={noop} onModel={noop} onMode={noop} />
  </>;
}

/** Whether two choices run the same orchestrator: the same login, adapter, model and thinking. */
const sameBackend = (a: ProjectChoice, b: ProjectChoice) =>
  a.connection === b.connection && (a.agent ?? '') === (b.agent ?? '') && profileId(a) === profileId(b);

/** Switch subscription, first in the ⇄ menu: the project's orchestrator goes on, conversation and
    all, on another login. */
export interface SubscriptionSwitch { current: BackendKey; accounts?: AccountsView | null; now: number; pick(c: BackendChoice): void }

function SubscriptionSection({ move }: { move: SubscriptionSwitch }) {
  const root = useRef<HTMLDivElement>(null);
  const { rows, error } = useBackendChoices(root);
  return <div ref={root} className="backend-picker">
    <p className="cs-menu-label">Continue on</p>
    <BackendRows rows={rows} current={move.current} accounts={move.accounts} now={move.now} error={error} onPick={c => move.pick(c)} />
    <p className="cs-menu-label">Other orchestrator conversations</p>
  </div>;
}

/** The header's ⇄ button: move the orchestrator to another subscription (`move`), open another
    orchestrator conversation for this project, or an empty one (`drafting`) that the first message starts. */
export function SwitchOrchestrator({ origin, drafting, triggerRef, onOpen, onDraft, move }: {
  origin: string; drafting?: ProjectChoice; triggerRef?: RefObject<HTMLButtonElement | null>;
  onOpen(id: string, trigger: HTMLButtonElement, keyboard: boolean): void; onDraft(choice: ProjectChoice | undefined): void;
  move?: SubscriptionSwitch;
}) {
  const id = useId();
  const own = useRef<HTMLButtonElement>(null);
  const trigger = triggerRef ?? own;
  const [open, setOpen] = useState(false);
  const { rows, error } = useChoices(open, origin, 'coordinator');
  useFocusChecked(trigger, open, rows);
  return <>
    <button ref={trigger} className="cs-icon" type="button" aria-haspopup="menu" aria-expanded={open} popoverTarget={id}
      aria-label="Switch orchestrator" title="Switch orchestrator" onKeyDown={openMenuOnArrow}><SwapIcon /></button>
    <MenuSurface id={id} label="Switch orchestrator" className="cs-menu" anchorRef={trigger} filter={false}
      onToggle={e => setOpen(e.newState === 'open')}>
      {() => <>{move && !drafting && <SubscriptionSection move={move} />}
        <ChoiceRows rows={rows} error={error} checked={c => drafting ? !c.chat && sameBackend(c, drafting) : c.chat === origin} pick={c => {
          if (c.chat === origin) onDraft(undefined);
          else if (c.chat) onOpen(c.chat, trigger.current!, false);
          else onDraft(c);
        }} /></>}
    </MenuSurface>
  </>;
}
