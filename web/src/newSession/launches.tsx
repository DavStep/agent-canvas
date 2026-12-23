import { useEffect, useMemo, useRef, useState } from 'react';
import type { FileRef } from '../../../shared/attachments.ts';
import type { NewSessionRequest } from '../../../shared/bridge.ts';
import type { SessionView, Snapshot } from '../../../shared/types.ts';
import { planId } from '../../../shared/runs.ts';
import { newSessionBridge } from '../bridge.ts';
import { PanelHeader } from '../chat/PanelHeader.tsx';
import { PanelEdge, type PanelEdgeProps } from '../chat/PanelEdge.tsx';
import { UserItem } from '../chat/items/UserItem.tsx';
import { errorText } from '../preview/BrowserTab.tsx';
import { keyOf, type NewSessionForm } from './form.ts';

export interface StartDraft {
  form: NewSessionForm;
  request: NewSessionRequest;
  files: FileRef[];
  after?: { id: string; name: string };
  unconfirmed?: boolean;
  acp?: SessionView['acp'];
}
interface Launch {
  key: string;
  card: SessionView;
  draft?: StartDraft;
  id?: string;
  error?: string;
}

function preview(key: string, draft: StartDraft): SessionView {
  const { request, form, after, acp } = draft;
  const at = Date.now();
  const name = form.text.trim().split('\n', 1)[0]!.slice(0, 100) || draft.files[0]?.name || 'Image attachment';
  return {
    id: key, launchKey: key, launchStatus: after ? 'Queuing' : 'Starting',
    provider: request.provider, acp, hostId: null, name, cwd: request.cwd, folder: keyOf(request.cwd),
    state: 'idle', need: null, activity: null, rawStatus: 'starting', stateSince: at, startedAt: at,
    branch: null, model: form.model, effort: form.effort, safety: request.safety, lastPromptAt: at,
    lastPrompt: name, lastAnswer: null, subagents: [], owner: 'nobody', ownerNote: null, host: null,
  };
}

// The launch key belongs to the element, the provider id to every operation.
// An early snapshot may contain an ACP record still negotiating permissions.
export function launchCards(cards: SessionView[], launches: Launch[], bindings?: Snapshot['launching']) {
  if (!launches.length) return cards;
  const byId = new Map(cards.map(c => [c.id, c]));
  for (const launch of launches) {
    const { key, card, id } = launch;
    if (!id && !launch.error && bindings?.[key]) byId.delete(bindings[key]!);
    const real = id && byId.get(id);
    if (real) byId.set(real.id, { ...real, launchKey: key });
    else byId.set(card.id, card);
  }
  return [...byId.values()];
}

export function useLaunches(snapshot: Snapshot | null, onConfirm: (key: string, id: string) => void) {
  const [{ list, keys }, update] = useState(() => ({ list: [] as Launch[], keys: new Map<string, string>() }));
  const setList = (change: (all: Launch[]) => Launch[]) => update(prev => ({ ...prev, list: change(prev.list) }));
  const discard = (key: string) => setList(all => all.filter(l => l.key !== key));
  const submit = (draft: StartDraft) => {
    const key = 'launch:' + [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
    const card = preview(key, draft);
    setList(all => [...all, { key, card, draft }]);
    const replace = (next: Launch) => setList(all => all.map(l => l.key === key ? next : l));
    void newSessionBridge.start(draft.request, draft.after?.id, key).then(
      id => {
        onConfirm(key, id);
        replace({ key, id, card: { ...card, id, launchStatus: draft.after ? 'Queuing' : 'Started' } });
      },
      error => {
        const message = errorText(error);
        replace({ key, draft: { ...draft, unconfirmed: message.startsWith('Delivery unconfirmed.') }, error: message, card: { ...card, launchStatus: message.includes('Start cancelled.') ? 'Cancelled' : 'Failed' } });
      },
    );
    return card;
  };
  // Keep only an element key once discovery catches up. No closed prompt/image cache.
  const known = useMemo(() => {
    if (!keys.size && !list.some(l => l.id)) return null;
    const ids = new Set(snapshot?.sessions.map(s => s.id));
    for (const r of snapshot?.runs ?? []) if (r.target.kind === 'new') ids.add(planId(r.id));
    return ids;
  }, [snapshot, list, keys]);
  useEffect(() => {
    if (!known) return;
    const done = list.filter(l => l.id && known.has(l.id));
    if (!done.length && [...keys.keys()].every(id => known.has(id))) return;
    // Transfer key ownership atomically, including across interrupted renders.
    update(prev => {
      const next = new Map([...prev.keys].filter(([id]) => known.has(id)));
      for (const l of done) next.set(l.id!, l.key);
      return { list: prev.list.filter(l => !done.includes(l)), keys: next };
    });
  }, [list, keys, known]);
  const board = (cards: SessionView[]) => {
    const bound = keys;
    if (!list.length && !bound.size) return cards;
    const started = new Map((snapshot?.runs ?? []).flatMap(run => run.startedId ? [[planId(run.id), run.startedId] as const] : []));
    const replacements = new Map<string, string>();
    for (const [plan, id] of started) {
      const key = bound.get(plan) ?? list.find(l => l.id === plan)?.key;
      if (key) replacements.set(id, key);
    }
    const keyed = cards.map(c => {
      const key = bound.get(c.id) ?? replacements.get(c.id);
      return key ? { ...c, launchKey: key } : c;
    });
    return launchCards(keyed, list.filter(l => !l.id || !started.has(l.id)), snapshot?.launching);
  };
  return { list, keys, board, submit, discard };
}

export function StartingChat({ launch, onClose, onEdit, onDiscard, width, onResize, closing }: PanelEdgeProps & {
  launch: Launch; onClose(): void; onEdit(draft: StartDraft): void; onDiscard(): void; closing?: boolean;
}) {
  const { card, draft, key, error } = launch;
  const [note, setNote] = useState('');
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (error || launch.id) return;
    const timer = setTimeout(() => setSlow(true), 10000);
    return () => clearTimeout(timer);
  }, [error, launch.id]);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  const cancel = async () => {
    setNote('Checking…');
    const stopped = await newSessionBridge.cancel(key).catch(() => false);
    setNote(stopped ? 'Cancelling…' : 'Already launching. Closing this panel leaves the request running.');
  };
  return <aside className={`chat-screen is-panel side-panel is-right${closing ? ' is-closing' : ''}`} aria-label="Chat panel" inert={closing} aria-hidden={closing || undefined}>
    <PanelHeader heading={heading} title={card.name} location={card.folder} onClose={onClose} />
    <section className="desk" aria-label="Chat">
      <div className="thread" role="log" aria-label="Conversation"><div className="thread-col">
        <UserItem item={{ kind: 'user', id: key, at: card.startedAt, text: draft?.request.text ?? card.name, images: draft?.request.images ?? [] }} />
      </div></div>
      {error && draft ? <div className="cs-banner is-warning" role="alert">
        <span>{error}</span>
        <button className="t-btn" onClick={() => onEdit(draft)}>Edit draft</button>
        <button className="t-btn" onClick={onDiscard}>Discard</button>
      </div> : <div className="cs-banner" role="status">
        <span>{note || (slow && !launch.id ? 'Still waiting for confirmation. You can leave this chat open or return later.' : card.launchStatus + '…')}</span>
        {!note && !launch.id && <button className="t-btn" onClick={cancel}>Cancel</button>}
      </div>}
    </section>
    <PanelEdge width={width} onResize={onResize} />
  </aside>;
}
