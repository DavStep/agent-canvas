// The conversation: the day, the owner's messages, the session's replies with their tool rows
// grouped, approvals and questions in place. It follows the newest item until the owner
// scrolls up, and loads older pages near the top.
import { Fragment, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { requestMessage, type AgentRequest } from '../../../shared/agentRequests.ts';
import type { AcpBadge } from '../../../shared/acp.ts';
import type { ApprovalAnswer, ChatItem, SessionProvider } from '../../../shared/chat.ts';
import { Creature } from '../creature/Creature.tsx';
import { creatureOf, type CreatureState } from '../creature/generate.ts';
import { CardIcon, type CardIconName } from '../components/CardIcon.tsx';
import { CARD_STATES } from '../cardState.ts';
import { ApprovalCard, type ApprovalItem } from './ApprovalCard.tsx';
import { AssistantItem } from './items/AssistantItem.tsx';
import { NoticeItem } from './items/NoticeItem.tsx';
import { ReasoningItem } from './items/ReasoningItem.tsx';
import { ToolRow, type ToolItem } from './items/ToolRow.tsx';
import { ToolGroupSummary } from './items/ToolGroupSummary.tsx';
import { ChatWidget, isWidgetTool } from '../agui/Widget.tsx';
import { UserItem } from './items/UserItem.tsx';
import { QuestionCard } from './QuestionCard.tsx';
import type { LookItem, SessionInterruption } from '../../../shared/types.ts';
import { LookList } from './LookList.tsx';
import { EvidenceContext, FileChanges, InlineEvidence, ItemPreviews, tablePreview } from '../artifacts/InlineEvidence.tsx';
import { takeRequest } from '../artifacts/store.ts';
import { HiddenMedia, TablePreview } from './ChatMedia.tsx';
import { LookOpen } from '../artifacts/LookOpen.tsx';
import { countdown, interruptionLabel, limitLine, limitReady, resetClock } from '../../../shared/interruption.ts';
import { useLiveNow } from './useLiveNow.ts';
import { resetFromText } from '../../../shared/resetTime.ts';
import { promptLine } from '../../../shared/attachments.ts';
import { isQuestion } from '../briefing.ts';
import { asksOwner, finishedReason } from '../../../shared/attention.ts';
import { replyLabels } from '../briefing.ts';
import { handoffsOf, type Handoff } from '../../../shared/delegation.ts';
import { HandoffChips } from './HandoffChips.tsx';
import { finalAnswer, foldedTurns, liveTurn, processOpen, setProcessOpen, type FoldedTurn } from './cleanTurns.ts';
import { LiveLine } from './items/LiveLine.tsx';
import { replyDeliveries } from '../../../shared/chatFiles.ts';
import { turnOutcomes } from '../../../shared/turnOutcomes.ts';
import { threadReplies } from './replyParts.ts';
import { openQuestion } from '../../../shared/outcome.ts';
import { Chevron } from './items/ToolRow.tsx';
import { useSettings } from '../settings.ts';

/** How far above the bottom the owner may be and still follow the newest item. */
export const FOLLOW_SLACK = 80;
/** Older items load when the owner scrolls this close to the top. */
const OLDER_AT = 240;

export function followsNewest(el: { scrollTop: number; scrollHeight: number; clientHeight: number }): boolean {
  return el.scrollHeight - el.clientHeight - el.scrollTop <= FOLLOW_SLACK;
}

/** Whether to keep following after a scroll event. Following stops the moment the owner moves
 *  up, however little, so a growing thread never pulls them back down; it resumes at the very
 *  bottom, or when they come back down to within the slack of it. */
export function followAfterScroll(
  following: boolean,
  el: { scrollTop: number; scrollHeight: number; clientHeight: number },
  lastTop: number,
): boolean {
  const gap = el.scrollHeight - el.clientHeight - el.scrollTop;
  if (gap <= 1) return true;
  if (el.scrollTop < lastTop - 1) return false;
  if (el.scrollTop > lastTop + 1 && gap <= FOLLOW_SLACK) return true;
  return following;
}

type ActivityBlock = Extract<ThreadBlock, { type: 'tools' | 'item' }>;

export type ThreadBlock =
  | { type: 'work'; key: string; blocks: ActivityBlock[] }
  | { type: 'day'; key: string; label: string }
  | { type: 'who'; key: string; at: number }
  | { type: 'item'; key: string; item: Exclude<ChatItem, { kind: 'tool' } | { kind: 'approval' }> }
  | { type: 'tools'; key: string; items: ToolItem[] }
  | { type: 'approval'; key: string; item: ApprovalItem; tool: ToolItem | null }
  /** The canvas agent's generative widget (render_widget, docs/agui.md), drawn in place of its tool row. */
  | { type: 'widget'; key: string; item: ToolItem }
  /** Clean answers: a finished turn's process, folded above its answer (cleanTurns.ts). */
  | { type: 'process'; key: string; turn: FoldedTurn; open: boolean };

/** Which finished turns fold (cleanTurns.ts) and which of them the owner opened. */
export interface ThreadFold { turns: readonly FoldedTurn[]; isOpen(key: string): boolean }

const pad = (n: number) => String(n).padStart(2, '0');
export const clock = (at: number): string => { const d = new Date(at); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

function dayLabel(at: number, now: number): string {
  const d = new Date(at);
  const today = new Date(now);
  const yesterday = new Date(now);
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return `Today ${clock(at)}`;
  if (d.toDateString() === yesterday.toDateString()) return `Yesterday ${clock(at)}`;
  return `${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' })} ${clock(at)}`;
}

/** Items → what the thread draws, in order. */
export function threadBlocks(items: ChatItem[], now: number, fold?: ThreadFold): ThreadBlock[] {
  // Clean answers: each folded turn's disclosure goes where its first reply item would be; the
  // items it holds are left out while it is closed, so they are never drawn (or mounted).
  const heads = new Map<string, { turn: FoldedTurn; open: boolean }>();
  // A running turn with nothing back yet: its live line follows the prompt.
  const tails = new Map<string, { turn: FoldedTurn; open: boolean }>();
  const hidden = new Set<string>();
  // An open process is the whole process: no Activity disclosure nests inside it.
  const shown = new Set<string>();
  for (const turn of fold?.turns ?? []) {
    const open = fold!.isOpen(turn.key);
    (turn.afterHead ? tails : heads).set(turn.headId, { turn, open });
    for (const id of turn.hidden) (open ? shown : hidden).add(id);
  }
  // A tool waiting on a pending approval is drawn inside the approval card.
  const held = new Map<string, string>();
  for (const i of items) if (i.kind === 'approval' && i.status === 'pending' && i.toolItemId !== null) held.set(i.toolItemId, i.id);
  for (const i of items) if (i.kind === 'question' && i.toolItemId) held.set(i.toolItemId, i.id);
  const tools = new Map(items.filter((i): i is ToolItem => i.kind === 'tool').map((t) => [t.id, t]));

  const out: ThreadBlock[] = [];
  let lastDay: string | null = null;
  let needWho = true;
  const dayOf = (item: ChatItem) => {
    const day = new Date(item.at).toDateString();
    if (day !== lastDay) {
      out.push({ type: 'day', key: `day-${item.id}`, label: dayLabel(item.at, now) });
      lastDay = day;
    }
  };
  for (const item of items) {
    const head = heads.get(item.id);
    if (head) {
      dayOf(item);
      if (needWho) { out.push({ type: 'who', key: `who-${item.id}`, at: item.at }); needWho = false; }
      out.push({ type: 'process', key: `process-${head.turn.key}`, turn: head.turn, open: head.open });
    }
    if (hidden.has(item.id)) continue;
    if (item.kind === 'reasoning' && !item.streaming && !item.text.trim()) continue;
    dayOf(item);
    if (item.kind === 'user') {
      out.push({ type: 'item', key: item.id, item });
      needWho = true;
      const tail = tails.get(item.id);
      if (tail) {
        out.push({ type: 'who', key: `who-live-${item.id}`, at: item.at }, { type: 'process', key: `process-${tail.turn.key}`, turn: tail.turn, open: tail.open });
        needWho = false;
      }
      continue;
    }
    if (item.kind === 'notice') { out.push({ type: 'item', key: item.id, item }); continue; }
    if (needWho) { out.push({ type: 'who', key: `who-${item.id}`, at: item.at }); needWho = false; }
    if (item.kind === 'tool') {
      if (held.has(item.id)) continue;
      if (isWidgetTool(item) && item.status !== 'failed' && item.status !== 'denied') { out.push({ type: 'widget', key: item.id, item }); continue; }
      const last = out[out.length - 1];
      if (last?.type === 'tools' && !item.media?.length && !last.items[0]?.media?.length && item.name !== 'image_generation' && last.items[0]?.name !== 'image_generation') last.items.push(item);
      else out.push({ type: 'tools', key: `tools-${item.id}`, items: [item] });
    } else if (item.kind === 'approval') {
      const tool = item.status === 'pending' && item.toolItemId !== null ? tools.get(item.toolItemId) ?? null : null;
      out.push({ type: 'approval', key: item.id, item, tool });
    } else {
      out.push({ type: 'item', key: item.id, item });
    }
  }
  // Once an answer arrives, collapse its routine progress into one disclosure. Interruptions,
  // decisions, failures, and media keep their own place in the conversation.
  const compact: ThreadBlock[] = [];
  let progress: ActivityBlock[] = [];
  for (const block of out) {
    if (shown.size > 0 && blockIds(block).some((id) => shown.has(id))) {
      compact.push(...progress);
      progress = [];
      compact.push(block);
      continue;
    }
    const routine = block.type === 'tools' && block.items.every(t => t.status === 'done' && !t.exitCode && !t.media?.length);
    if (routine || (block.type === 'item' && (block.item.kind === 'reasoning' ||
      (block.item.kind === 'assistant' && block.item.commentary && !block.item.text.includes(']('))))) {
      progress.push(block);
      continue;
    }
    if (progress.length > 1 && block.type === 'item' && block.item.kind === 'assistant' && !block.item.commentary) {
      compact.push({ type: 'work', key: `work-${progress[0]!.key}`, blocks: progress });
    } else compact.push(...progress);
    progress = [];
    compact.push(block);
  }
  return compact.concat(progress);
}

/** How long an open process takes to fold away before it unmounts: matches --t-exit (motion.css). */
const PROCESS_EXIT_MS = 140;

/** The chat item ids a block draws. */
export function blockIds(b: ThreadBlock): string[] {
  switch (b.type) {
    case 'item': case 'approval': case 'widget': return [b.item.id];
    case 'tools': return b.items.map((t) => t.id);
    case 'work': return b.blocks.flatMap(blockIds);
    default: return [];
  }
}

/** Blocks in order, with each open process's consecutive blocks gathered into one group. */
export function groupProcess(blocks: readonly ThreadBlock[], inProcess: ReadonlyMap<string, string>): { turn: string | null; blocks: ThreadBlock[] }[] {
  const out: { turn: string | null; blocks: ThreadBlock[] }[] = [];
  for (const b of blocks) {
    const turn = inProcess.get(b.key) ?? null;
    const last = out[out.length - 1];
    if (turn !== null && last?.turn === turn) last.blocks.push(b);
    else out.push({ turn, blocks: [b] });
  }
  return out;
}

/** "42s", "3m 05s", "1h 12m": how long a turn took. */
export function tookLabel(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${pad(s % 60)}s`;
  return `${Math.floor(s / 3600)}h ${pad(Math.floor((s % 3600) / 60))}m`;
}

/** The finished turn a thread ends on: its last item is a complete answer. `tookMs` runs from the
    prompt that started it, and is null when that prompt is not on the page or the times are off. */
export function finishedTurn(items: ChatItem[]): { tookMs: number | null } | null {
  const last = items[items.length - 1];
  if (last?.kind !== 'assistant' || last.streaming || last.commentary) return null;
  const prompt = items.findLast((i) => i.kind === 'user');
  const took = prompt ? last.at - prompt.at : 0;
  return { tookMs: took >= 1000 ? took : null };
}

/** How the turn a thread ends on ended, for its closing divider: Done only for a real finish. */
/** `reset`: cut off by a limit that has since reset (calm green: it can be continued). `resetsAt`:
    a pending limit's reset, so the divider can count down to it. */
export interface TurnEnding { kind: 'done' | 'stopped' | 'limit' | 'reset' | 'error' | 'killed'; label: string; tookMs: number | null; resetsAt?: number;
  /** Where a finished turn handed its work (shared/delegation.ts): its divider says Delegated and names them. */
  handoffs?: Handoff[] }

/** Claude's own words for a usage limit, which arrive as an ordinary answer ("You've hit your
    5-hour limit · resets 11:10pm"); Codex's likewise ("You've hit your usage limit…"). */
const LIMIT_TEXT = /^(?:API Error: )?(?:You've hit your\b.*\blimit|Claude AI usage limit reached|.*usage limit reached)/i;
const MANUAL_STOP = /^\[Request interrupted by user/;

/** The divider under a resting thread: the session's interruption when it has one, else what the
    last item shows (a limit message, an error, the owner's Stop), else Done for a complete answer. */
export function turnEnding(items: ChatItem[], interruption: SessionInterruption | null, now: number): TurnEnding | null {
  const last = items[items.length - 1];
  if (interruption) {
    if (interruption.kind !== 'limit') return { kind: interruption.kind, label: interruptionLabel(interruption, now), tookMs: null };
    const ready = limitReady(interruption, now);
    return { kind: ready ? 'reset' : 'limit', label: limitLine(interruption, now), tookMs: null,
      ...(!ready && interruption.resetsAt !== null ? { resetsAt: interruption.resetsAt } : {}) };
  }
  if (!last) return null;
  if (last.kind === 'notice') {
    if (last.level === 'error') return { kind: 'error', label: 'Error', tookMs: null };
    return last.text === 'Stopped' ? { kind: 'stopped', label: 'Stopped', tookMs: null } : null;
  }
  if (last.kind === 'user' && MANUAL_STOP.test(last.text)) return { kind: 'stopped', label: 'Stopped', tookMs: null };
  const done = finishedTurn(items);
  if (!done || last.kind !== 'assistant') return null;
  const text = last.text.trim();
  if (text.length < 400 && LIMIT_TEXT.test(text)) {
    const resetsAt = resetFromText(text, last.at);
    if (resetsAt === null) return { kind: 'limit', label: 'Limit hit', tookMs: null };
    if (resetsAt <= now) return { kind: 'reset', label: 'Limit reset · you can continue', tookMs: null };
    return { kind: 'limit', label: `Limit hit · resets ${resetClock(resetsAt, now)} · in ${countdown(resetsAt, now)}`, tookMs: null, resetsAt };
  }
  if (/^API Error:/.test(text)) return { kind: 'error', label: 'Error', tookMs: null };
  // The card's own word for the turn (shared/attention.ts replyReason): Blocked, Plan ready, Asks you
  // when the answer ends by asking the owner something, Answered, Unchecked, or Done for work
  // changed and checked. Handed to other sessions: Delegated, unless it asks the owner something;
  // as on the card, a delegated turn's own outcome does not count (its work is elsewhere).
  const handoffs = turnHandoffs(items);
  const turn = items.slice(Math.max(0, items.findLastIndex((i) => i.kind === 'user' && !MANUAL_STOP.test(i.text))));
  // A Question block anywhere in the final answer (the one the chat draws with a reply field) waits
  // on the owner as the card does ("Question"), even when a Suggestion follows it; never "Done".
  const asked = openQuestion(finalAnswer(turn.slice(1)).map((i) => (i.kind === 'assistant' ? i.text : '')).join('\n\n')) !== null;
  const asks = asked || asksOwner(text);
  const outcome = handoffs.length > 0 ? undefined : [...turnOutcomes(turn, true).values()].at(-1);
  const why = finishedReason({ asks, outcome, answered: answeredTurn(items), shows: false });
  const label = handoffs.length > 0 && !asks ? 'Delegated' : why === null ? 'Done' : why === 'asks' && asked ? 'Question' : replyLabels[why];
  return { kind: 'done', label, tookMs: done.tookMs, ...(handoffs.length > 0 ? { handoffs } : {}) };
}

/** The closing divider's tone and icon by its word, the card's icon for the same state
    (web/src/cardState.ts); null is Done's check mark. */
const DIVIDER_LOOK: Record<string, { tone: string; icon: CardIconName }> = {
  Answered: { tone: ' is-answered', icon: CARD_STATES.answered.icon! },
  'Asks you': { tone: ' is-asks', icon: CARD_STATES.asks.icon! },
  Question: { tone: ' is-asks', icon: CARD_STATES.question.icon! },
  'Plan ready': { tone: ' is-plan', icon: CARD_STATES.plan.icon! },
  Blocked: { tone: ' is-blocked', icon: CARD_STATES.blocked.icon! },
  Unchecked: { tone: ' is-unchecked', icon: CARD_STATES.unchecked.icon! },
};
export const dividerLook = (label: string): { tone: string; icon: CardIconName | null } => DIVIDER_LOOK[label] ?? { tone: '', icon: null };

/** The sessions the last turn handed work to: its calls to them that went through. */
export function turnHandoffs(items: ChatItem[]): Handoff[] {
  const at = items.findLastIndex((i) => i.kind === 'user');
  return handoffsOf(items.slice(at + 1).flatMap((i) => (i.kind === 'tool'
    ? [{ name: i.name, target: i.target, output: i.output, failed: i.status !== 'done' }] : [])));
}

/** The last turn answered a question and edited nothing: its divider says Answered, not Done. */
function answeredTurn(items: ChatItem[]): boolean {
  const at = items.findLastIndex((i) => i.kind === 'user');
  if (at < 0 || !isQuestion(promptLine((items[at] as Extract<ChatItem, { kind: 'user' }>).text))) return false;
  return !items.slice(at + 1).some((i) => i.kind === 'tool' && (i.tool === 'edit' || i.diffs.length > 0));
}

export interface ThreadProps {
  approvalOrigin?: import('./explainApproval.ts').ApprovalOrigin;
  request?: AgentRequest;
  sessionId: string;
  provider: SessionProvider;
  /** An ACP session's agent: its name and icon stand in for the provider's. */
  acp?: AcpBadge;
  creatureState: CreatureState;
  projectOrchestrator?: boolean;
  items: ChatItem[];
  hasOlder: boolean;
  now: number;
  /** The session is at rest (no turn running): a thread that ends on an answer is marked Done. */
  resting: boolean;
  ownerChecked?: boolean;
  /** The call the owner picked in Live work (null while it follows the newest): its row is marked
      and, in a collapsed group, revealed. */
  pickedTool: string | null;
  onSelectTool(id: string): void;
  onLoadOlder(): Promise<void>;
  onAnswerApproval(id: string, answer: ApprovalAnswer): Promise<void>;
  previewedWidgets?: ReadonlySet<string>;
  /** The open Question paragraphs of the latest answer are being asked in the composer. */
  asking?: boolean;
  activeQuestion?: { request: string; question: string };
  /** What an empty thread says instead of "No messages yet." */
  emptyNote?: ReactNode;
  /** How the session's last turn was cut off, if it was: the divider says so instead of Done. */
  interruption?: SessionInterruption | null;
  /** Shown right under the closing divider: the interrupted turn's Continue and Abort. */
  footer?: ReactNode;
  /** The settled checklist belongs with the conversation it completed. */
  planEntry?: { at: number; node: ReactNode };
  /** What the last turn made to look at, listed under its divider; `pending` while the session
      waits on the owner to look (its card says "To look at"): the divider says so, in purple. */
  look?: { pending: boolean; items: readonly LookItem[] } | null;
  /** The owner opened one of them, or the turn's preview. */
  onLook?(): void;
  /** A session's title by id, for the chips naming where a delegated turn's work went; null: gone. */
  sessionTitle?(id: string): string | null;
  /** Opens that session's chat (a chip). */
  onOpenSession?(id: string, trigger: HTMLButtonElement, keyboard: boolean): void;
  /** Drawn right under a folded turn's final answer (or its summary line), by the turn's key: the
      place for what the turn made (an artifacts strip) to sit beside its answer. */
  answerAside?(turnKey: string): ReactNode;
  /** False: never fold finished turns, whatever Settings says. */
  cleanAnswers?: boolean;
  /** A turn is under way: with Clean answers its steps fold behind one live line. */
  working?: boolean;
}

type ApprovalBlock = Extract<ThreadBlock, { type: 'approval' }>;

/** Mounted only while requests wait. Keep the position through provider updates, including
    requests that arrive or expire while the owner is reading the first one. */
function PendingApprovals({ requests, onAnswer, context }: {
  context?: ThreadProps['approvalOrigin'];
  requests: ApprovalBlock[];
  onAnswer: (answer: ApprovalAnswer) => Promise<void>;
}) {
  const ids = requests.map(({ item }) => item.id);
  const head = requests[0]!;
  const [queue, setQueue] = useState(() => ({ ids, position: 1 }));
  if (ids.length !== queue.ids.length || ids.some((id, index) => queue.ids[index] !== id)) {
    const index = queue.ids.indexOf(head.item.id);
    setQueue({ ids, position: index < 0 ? 1 : queue.position + index });
  }
  const total = queue.position + requests.length - 1;
  return <ApprovalCard key={head.item.id} item={head.item} tool={head.tool} context={context}
    progress={total > 1 ? `${queue.position} of ${total}` : undefined}
    onAnswer={onAnswer} />;
}

/** These three analyses ignore the unfinished response, but need the prompt
    itself (including a quoted reply). Reuse only a fully identical prefix:
    older pages, revised decisions and history replacements invalidate it. */
export function throughPrompt(items: ChatItem[], previous: ChatItem[]): ChatItem[] {
  const length = items.findLastIndex(item => item.kind === 'user') + 1;
  if (previous.length === length && previous.every((item, i) => item === items[i])) return previous;
  return items.slice(0, length);
}

const FinishedProcess = memo(function FinishedProcess({ turn, open, toggle }: {
  turn: FoldedTurn; open: boolean; toggle(turn: FoldedTurn, open: boolean): void;
}) {
  return <div className="t-process" data-turn={turn.key}>
    <button type="button" className="t-activity t-process-toggle" aria-expanded={open} onClick={() => toggle(turn, open)}>
      <Chevron open={open} />
      <span>Process · {turn.steps} {turn.steps === 1 ? 'step' : 'steps'}{turn.tookMs !== null && ` · ${tookLabel(turn.tookMs)}`}</span>
    </button>
    {turn.summary !== null && !open && <p className="t-process-summary">{turn.summary}</p>}
  </div>;
});

export function Thread(p: ThreadProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const column = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const fromBottom = useRef(0);
  const lastTop = useRef(0);
  const firstId = useRef<string | null>(null);
  const loading = useRef(false);
  // Analyse the complete transcript (answers, approvals, evidence), but mount recent
  // rows first. Keep a stable boundary as a stream grows beneath a reader.
  const [boundary, setBoundary] = useState<string | null | undefined>(undefined);
  const pageBack = useRef<(() => void) | null>(null);
  const anchor = useRef<{ row: Element; top: number } | null>(null);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  // Bumped when a turn's Process opens or closes, so what waits for its contents looks again.
  const [openTick, setOpenTick] = useState(0);

  // Track expansion by a member id so appending or prepending calls preserves the disclosure.
  const [expandedTools, setExpandedTools] = useState<Set<string>>(() => new Set());
  useLayoutEffect(() => {
    const id = p.pickedTool;
    if (id !== null) setExpandedTools((ids) => ids.has(id) ? ids : new Set(ids).add(id));
  }, [p.pickedTool]);

  const loadOlder = () => {
    if (pageBack.current) { pageBack.current(); return; }
    if (loading.current || !p.hasOlder) return;
    loading.current = true;
    p.onLoadOlder().catch(() => {}).finally(() => { loading.current = false; });
  };

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    follow.current = followAfterScroll(follow.current, el, lastTop.current);
    lastTop.current = el.scrollTop;
    fromBottom.current = el.scrollHeight - el.scrollTop;
    if (el.scrollTop < OLDER_AT) loadOlder();
  };

  // Stop following as soon as the owner reaches to scroll up, before the scroll event lands,
  // so streaming growth in between cannot snap them back to the bottom.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const scrollable = () => el.scrollTop > 0 && el.scrollHeight > el.clientHeight + 1;
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY < 0 && Math.abs(e.deltaY) >= Math.abs(e.deltaX) && scrollable()) follow.current = false;
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === 'ArrowUp' || e.key === 'PageUp' || e.key === 'Home') && scrollable()) follow.current = false;
    };
    el.addEventListener('wheel', onWheel, { passive: true });
    el.addEventListener('keydown', onKey);
    return () => { el.removeEventListener('wheel', onWheel); el.removeEventListener('keydown', onKey); };
  }, []);

  // After each change: stay on the newest item while following; keep the view still when an
  // older page arrives above it.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const first = p.items[0]?.id ?? null;
    const prepended = firstId.current !== null && first !== firstId.current;
    const saved = anchor.current;
    anchor.current = null;
    firstId.current = first;
    if (follow.current) el.scrollTop = el.scrollHeight;
    else if (saved?.row.isConnected) {
      el.scrollTop += saved.row.getBoundingClientRect().top - saved.top;
    } else if (prepended) el.scrollTop = el.scrollHeight - fromBottom.current;
    lastTop.current = el.scrollTop;
    fromBottom.current = el.scrollHeight - el.scrollTop;
  }, [p.items, boundary, p.planEntry?.at]);

  const evidence = useContext(EvidenceContext);
  useEffect(() => {
    const req = evidence?.request;
    if (req?.tab !== 'walkthrough' || !evidence?.layout) return;
    const targets = column.current?.querySelectorAll<HTMLElement>('[data-evidence-turn]');
    const target = targets?.[targets.length - 1] ?? scroller.current?.closest('.desk')?.querySelector<HTMLElement>('.af-option-inspect button');
    if (!target) return;
    follow.current = false;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'center' });
    takeRequest(req);
  }, [evidence?.request, evidence?.layout, openTick]);

  const revealed = useRef<AgentRequest>(undefined);
  useLayoutEffect(() => {
    const task = p.request;
    if (!task || task.thread !== p.sessionId || revealed.current === task) return;
    const id = requestMessage(task, p.items);
    if (id) {
      const bubble = column.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`);
      if (bubble) {
        follow.current = false;
        bubble.scrollIntoView({ block: 'center', behavior: 'instant' });
        revealed.current = task;
      }
    } else if (p.hasOlder && p.items.length && task.at <= p.items[0]!.at) {
      loadOlder();
    }
  }, [p.request, p.items, p.sessionId, p.hasOlder]);

  // The thread also grows without a new item (a row opened, an image loaded): stay at the
  // bottom then too while following.
  useEffect(() => {
    const el = scroller.current;
    const col = column.current;
    if (!el || !col || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() => {
      if (follow.current) el.scrollTop = el.scrollHeight;
      else if (el.scrollHeight <= el.clientHeight + 1) follow.current = true;
      lastTop.current = el.scrollTop;
      fromBottom.current = el.scrollHeight - el.scrollTop;
    });
    watch.observe(col);
    return () => watch.disconnect();
  }, []);

  // Stable callbacks, so the memoised rows and cards redraw only when their own item changes.
  const latest = useRef(p);
  useLayoutEffect(() => { latest.current = p; });
  const toggle = useCallback((id: string) => {
    setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
    latest.current.onSelectTool(id);
  }, []);
  const answers = useRef(new Map<string, { approval(a: ApprovalAnswer): Promise<void> }>());
  const answersFor = (id: string) => {
    let h = answers.current.get(id);
    if (!h) {
      h = { approval: (a) => latest.current.onAnswerApproval(id, a) };
      answers.current.set(id, h);
    }
    return h;
  };

  const providerName = p.acp?.name ?? (p.provider === 'codex' ? 'Codex' : 'Claude');
  const identity = p.projectOrchestrator ? { provider: 'orchestrator' as const } : creatureOf({ provider: p.provider, acp: p.acp });
  // Clean answers (Settings → Agents, on unless turned off): finished turns fold their process.
  const clean = (useSettings()?.cleanAnswers ?? true) && p.cleanAnswers !== false;
  // The turn whose process is opening (it unfolds) or closing (it folds away, then unmounts).
  const [moving, setMoving] = useState<{ key: string; closing: boolean } | null>(null);
  const previous = useRef<ChatItem[]>([]);
  const completed = p.resting ? p.items : throughPrompt(p.items, previous.current);
  useLayoutEffect(() => { previous.current = completed; }, [completed]);
  const finished = useMemo(() => clean ? foldedTurns(completed, p.resting) : [], [clean, completed, p.resting]);
  // The last turn while it runs, or waits on the owner (an approval, a question): one live line.
  const live = clean && (p.working || p.creatureState === 'needs_you') ? liveTurn(p.items, !!p.working) : null;
  const turns = live && !finished.some((t) => t.key === live.key) ? [...finished, live] : finished;
  // A call picked in Live work opens the fold that holds it, so the thread can mark its row.
  const picked = p.pickedTool === null ? null : turns.find((t) => t.hidden.has(p.pickedTool!))?.key ?? null;
  const isOpen = (key: string) => key === picked || processOpen(p.sessionId, key) || (moving?.key === key && moving.closing);
  const blocks = threadBlocks(p.items, p.now, clean ? { turns, isOpen } : undefined);
  // Each finished turn's outcome, drawn above its final answer whether or not its process folds.
  const settledOutcome = p.resting && !p.interruption;
  const outcomes = useMemo(() => turnOutcomes(completed, settledOutcome), [completed, settledOutcome]);
  const files = useMemo(() => replyDeliveries(completed), [completed]);
  const replies = useMemo(() => threadReplies(completed, p.resting), [completed, p.resting]);
  const asked = useMemo(() => {
    const open = new Map<string, Set<number>>();
    if (p.asking) for (const c of replies.open) open.set(c.item, (open.get(c.item) ?? new Set()).add(c.part));
    return open;
  }, [replies, p.asking]);
  // File changes, checks and supporting evidence live in Process. Explicit media
  // links, tool previews and visual choices stay with the visible item that owns them.
  const folded = new Set(turns.map((t) => t.key));
  const filesHost = clean && p.resting ? finished.at(-1)?.key ?? null : null;
  // Evidence not tied to a loaded turn ("Saved session evidence") folds into the latest turn's.
  const sessionHost = clean && evidence?.layout?.groups.has(null) ? turns.at(-1)?.key ?? null : null;
  const walkHost = clean ? turns.findLast((t) => evidence?.layout?.groups.has(t.key))?.key ?? sessionHost : null;
  useEffect(() => {
    const tab = evidence?.request?.tab;
    const host = tab === 'diff' ? filesHost : tab === 'walkthrough' ? walkHost : null;
    if (host === null || processOpen(p.sessionId, host)) return;
    setProcessOpen(p.sessionId, host, true);
    setMoving(null);
    setOpenTick((n) => n + 1);
  }, [evidence?.request, filesHost, walkHost, p.sessionId]);
  const toggleProcess = useCallback((turn: FoldedTurn, open: boolean) => {
    if (!open) follow.current = false;
    const quiet = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    setProcessOpen(p.sessionId, turn.key, !open);
    if (open && !quiet) {
      setMoving({ key: turn.key, closing: true });
      setTimeout(() => setMoving((m) => (m?.key === turn.key && m.closing ? null : m)), PROCESS_EXIT_MS);
    } else setMoving(open ? null : { key: turn.key, closing: false });
    setOpenTick((n) => n + 1);
  }, [p.sessionId]);
  // Where each folded turn ends in sight: its answer's last item, else its disclosure.
  const asideAfter = new Map<string, string>();
  if (p.answerAside) for (const turn of turns) if (!turn.live) asideAfter.set(turn.answer[turn.answer.length - 1] ?? `process:${turn.key}`, turn.key);
  const aside = (b: ThreadBlock): ReactNode => {
    if (!p.answerAside) return null;
    const key = b.type === 'process' ? asideAfter.get(`process:${b.turn.key}`) : blockIds(b).map((id) => asideAfter.get(id)).find((k) => k !== undefined);
    return key === undefined ? null : <div key={`aside-${key}`} className="t-answer-aside">{p.answerAside(key)}</div>;
  };
  // The blocks an open process holds, by key: drawn together in one body that unfolds.
  const inProcess = new Map<string, string>();
  for (const turn of turns) {
    if (!isOpen(turn.key)) continue;
    for (const b of blocks) if (blockIds(b).some((id) => turn.hidden.has(id))) inProcess.set(b.key, turn.key);
  }
  // Keep the actionable card at the foot of the conversation. Settled requests keep their
  // original places in history, with their decisions and tool rows.
  const pending: ApprovalBlock[] = [];
  const history = blocks.filter((block) => {
    if (block.type !== 'approval' || block.item.status !== 'pending') return true;
    pending.push(block);
    return false;
  });
  const settled = p.resting ? turnEnding(p.items, p.interruption ?? null, p.now) : null;
  // A pending limit counts down by the second, and the divider turns to "Limit reset" on time.
  const liveNow = useLiveNow(p.now, settled?.resetsAt ?? null);
  const finish = settled && liveNow !== p.now ? turnEnding(p.items, p.interruption ?? null, liveNow) : settled;
  const ending = p.ownerChecked && finish?.kind === 'done' && finish.label === 'Unchecked'
    ? { ...finish, label: 'Checked by you' } : finish;
  const draw = (b: ThreadBlock, insideWork = false): ReactNode => {
    switch (b.type) {
      case 'process': {
        const open = b.open && !(moving?.key === b.turn.key && moving.closing);
        if (b.turn.live) return <LiveLine key={b.key} turn={b.turn} step={b.turn.live} open={open} onToggle={() => toggleProcess(b.turn, open)}
          agent={<Creature {...identity} state={b.turn.live.working ? 'working' : p.creatureState} size={20} />} />;
        return <FinishedProcess key={b.key} turn={b.turn} open={open} toggle={toggleProcess} />;
      }
      case 'work': {
        const ids = b.blocks.flatMap(block => block.type === 'tools' ? block.items.map(t => t.id) : [block.key]);
        const expanded = ids.some(id => expandedTools.has(id));
        return <div key={b.key} className="t-activity-block">
          <button type="button" className="t-activity" aria-expanded={expanded} onClick={() => {
            if (!expanded) follow.current = false;
            setExpandedTools(current => {
              const next = new Set(current);
              if (expanded) ids.forEach(id => next.delete(id)); else next.add(ids[0]!);
              return next;
            });
          }}><span aria-hidden="true">{expanded ? '⌄' : '›'}</span>Activity · {ids.length} steps</button>
          {expanded && b.blocks.map(block => draw(block, true))}
        </div>;
      }
      case 'day': return <div key={b.key} className="t-day">{b.label}</div>;
      case 'who':
        return (
          <div key={b.key} className="t-who">
            {/* While a live line shows the agent at work, the header portrait holds still. */}
            <Creature {...identity} state={live ? 'done' : p.creatureState} size={20} />
            <b>{p.projectOrchestrator ? 'Project orchestrator' : providerName}</b><span>{clock(b.at)}</span>
          </div>
        );
      case 'tools': {
        const grouped = !insideWork && b.items.length > 1;
        const expanded = !grouped || b.items.some((t) => expandedTools.has(t.id));
        const toggleGroup = () => {
          // Keep the disclosure under the pointer when a long list opens at the bottom.
          if (!expanded) follow.current = false;
          setExpandedTools((ids) => {
            const next = new Set(ids);
            if (expanded) for (const t of b.items) next.delete(t.id);
            else next.add(b.items[0]!.id);
            return next;
          });
        };
        return (
          <div key={b.key} className="t-activity-block">
            {grouped && <ToolGroupSummary items={b.items} expanded={expanded} onToggle={toggleGroup} />}
            {expanded && <div className="t-log">
              {b.items.map((t) => <ToolRow key={t.id} item={t} open={open.has(t.id)} selected={p.pickedTool === t.id} onToggle={toggle} />)}
            </div>}
          </div>
        );
      }
      case 'widget':
        return <ChatWidget key={b.key} item={b.item} previewed={p.previewedWidgets} />;
      case 'approval':
        return <ApprovalCard key={b.key} item={b.item} tool={b.tool} context={p.approvalOrigin} onAnswer={answersFor(b.item.id).approval} />;
      case 'item':
        switch (b.item.kind) {
          case 'user': return <UserItem key={b.key} item={b.item} replyText={replies.replies.get(b.item.id)} />;
          case 'assistant':
            return <AssistantItem key={b.key} item={b.item} files={files.get(b.item.id)} outcome={outcomes.get(b.item.id)} asks={replies.sources.has(b.item.id)}
              answered={replies.answered.get(b.item.id)} open={asked.get(b.item.id)} />;
          case 'reasoning': return <ReasoningItem key={b.key} item={b.item} />;
          case 'notice': return <NoticeItem key={b.key} item={b.item} />;
          case 'question': return <QuestionCard key={b.key} item={b.item} />;
        }
    }
  };

  // A media tool has its own block even when its output is collapsed. Resolve by
  // the transcript ID, never by the synthetic key of a tool group or Process.
  const drawWithPreviews = (block: ThreadBlock) => {
    const id = block.type === 'item' ? block.item.id : block.type === 'tools' && block.items.length === 1 ? block.items[0]!.id : null;
    if (!id) return draw(block);
    const tables = evidence?.layout?.tables.get(id);
    return <HiddenMedia.Provider key={block.key} value={evidence?.layout?.inline.get(id)}>
      <TablePreview.Provider value={tables && tablePreview(tables, evidence?.data?.walkthrough?.checks ?? [])}>
        {draw(block)}
      </TablePreview.Provider>
      {evidence?.layout?.previews.has(id) && <ItemPreviews item={id} active={p.activeQuestion} />}
    </HiddenMedia.Provider>;
  };
  const rows = groupProcess(history, inProcess);
  // Keep a completed plan before the next prompt, outside folded processes
  // and above the final divider. Later turns scroll it away like any reply.
  const entry = p.planEntry;
  const nextPrompt = entry && rows.findIndex(({ blocks: [b] }) =>
    b?.type === 'item' && b.item.kind === 'user' && b.item.at > entry.at);
  const before = nextPrompt === undefined || nextPrompt < 0 ? rows.length
    : rows[nextPrompt - 1]?.blocks[0]?.type === 'day' ? nextPrompt - 1 : nextPrompt;
  const pageSize = 48;
  const reveal = p.request || evidence?.request || p.pickedTool || p.activeQuestion ||
    p.items.some(item => (item.kind === 'approval' || item.kind === 'question') && item.status === 'pending');
  const offset = reveal || boundary === null ? 0 : boundary === undefined ? Math.max(0, rows.length - pageSize)
    : Math.max(0, rows.findIndex(g => g.blocks[0]!.key === boundary));
  useLayoutEffect(() => {
    if (boundary === undefined || reveal && boundary) setBoundary(offset ? rows[offset]!.blocks[0]!.key : null);
    pageBack.current = offset ? () => {
      // scrollHeight includes transient overflow from incoming bubble animations.
      // Measure a retained row only when paging, never on a streaming delta.
      const top = scroller.current?.getBoundingClientRect().top ?? 0;
      const bubbles = column.current?.querySelectorAll('[data-message-id]');
      const row = bubbles && [...bubbles].find(el => el.getBoundingClientRect().top >= top);
      if (row) anchor.current = { row, top: row.getBoundingClientRect().top };
      setBoundary(offset > pageSize ? rows[offset - pageSize]!.blocks[0]!.key : null);
    } : null;
  });
  const filesRow = filesHost === null ? -1 : rows.findLastIndex((g) => g.turn === filesHost);
  const after = new Map<number, string>();
  if (evidence?.layout) {
    const { turns, groups } = evidence.layout;
    const last = new Map<string, number>();
    rows.forEach((row, index) => {
      for (const b of row.blocks) {
        const ids = b.type === 'process' ? [b.turn.key] : blockIds(b);
        for (const id of ids) {
          const key = turns.get(id);
          if (key && groups.has(key)) last.set(key, index);
        }
      }
    });
    for (const [key, index] of last) if (!folded.has(key)) after.set(index, key);
  }
  // A folded turn's evidence: at the foot of its open Process.
  const evidenceIn = new Map<number, string>();
  if (evidence?.layout) for (const key of folded) {
    if (!evidence.layout.groups.has(key)) continue;
    const index = rows.findLastIndex((g) => g.turn === key);
    if (index >= 0) evidenceIn.set(index, key);
  }
  const sessionRow = sessionHost === null ? -1 : rows.findLastIndex((g) => g.turn === sessionHost);
  return (
    <div ref={scroller} className="thread" onScroll={onScroll} aria-label="Conversation" role="log">
      <div ref={column} className="thread-col">
        {(offset > 0 || p.hasOlder) && <button type="button" className="t-older" onClick={loadOlder}>Earlier messages</button>}
        {sessionHost === null && <InlineEvidence turn={null} />}
        {before <= offset && entry?.node}
        {blocks.length === 0 ? <div className="t-empty">{p.emptyNote ?? 'No messages yet.'}</div> : rows.map((g, i) => i < offset ? null : <Fragment key={g.blocks[0]!.key}>
          {g.turn === null ? <>{drawWithPreviews(g.blocks[0]!)}{aside(g.blocks[0]!)}</> : (
          <div key={`body-${g.blocks[0]!.key}`} className={`t-process-body${moving?.key === g.turn ? (moving.closing ? ' is-closing' : ' is-opening') : ''}`}>
            {g.blocks.map(drawWithPreviews)}
            {i === sessionRow && <InlineEvidence turn={null} />}
            {evidenceIn.has(i) && <InlineEvidence turn={evidenceIn.get(i)!} />}
            {i === filesRow && <FileChanges />}
          </div>
        )}{after.has(i) && <InlineEvidence turn={after.get(i)!} />}
          {i + 1 === before && entry?.node}
        </Fragment>)}
        {pending.length > 0 && <PendingApprovals requests={pending} context={p.approvalOrigin} onAnswer={answersFor(pending[0]!.item.id).approval} />}
        {ending && (ending.kind === 'done' ? <>
          {/* The same state as the card: "To look at" (purple) while what the turn made waits to
              be seen, with exactly what that is under it; else Done. */}
          {p.look?.pending && p.look.items.length > 0 && ending.label !== 'Plan ready' && ending.label !== 'Blocked' ? (
            <div className="t-done is-look" role="status">
              <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="4.6" /><circle cx="6" cy="6" r="1.8" /></svg>
              <b>To look at</b>{ending.tookMs !== null && <span>· in {tookLabel(ending.tookMs)}</span>}
              <LookOpen sessionId={p.sessionId} />
            </div>
          ) : ending.label === 'Delegated' ? (
            // Handed to other sessions: its own calm colour and a hand-off arrow; nothing to check.
            <div className="t-done is-delegated" role="status">
              <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M5 2.5H2.5v7h7V7M6.5 2.5h3v3M9.5 2.5 5.5 6.5" /></svg>
              <b>Delegated</b>{ending.tookMs !== null && <span>in {tookLabel(ending.tookMs)}</span>}
            </div>
          ) : (
            <div className={`t-done${dividerLook(ending.label).tone}`} role="status">
              {dividerLook(ending.label).icon ? <CardIcon name={dividerLook(ending.label).icon!} /> :
                <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 6.4 5 8.8l4.5-5.4" /></svg>}
              <b>{ending.label}</b>{ending.tookMs !== null && <span>in {tookLabel(ending.tookMs)}</span>}
            </div>
          )}
          {ending.handoffs && <HandoffChips handoffs={ending.handoffs} title={p.sessionTitle} onOpen={p.onOpenSession} />}
          {p.look && p.look.items.length > 0 && <LookList items={p.look.items.filter(l => !l.path || !evidence?.layout?.paths.has(evidence.layout.keyFor(l.path)))} onOpen={() => p.onLook?.()} />}
        </> : (
          // Not done: stopped by the owner (quiet), or cut off (red, with a "!" like the card's dot).
          // A limit that has reset: calm green, a dot instead of the "!".
          <div className={`t-done is-${ending.kind === 'stopped' ? 'stopped' : ending.kind === 'reset' ? 'reset' : 'interrupted'}`} role="status">
            {ending.kind === 'reset' ? <i className="ready-dot" aria-hidden="true" /> : ending.kind !== 'stopped' && <i className="alert-dot" aria-hidden="true">!</i>}
            <b>{ending.label}</b>
          </div>
        ))}
        {/* Without a finished Process to hold them, the file changes close the thread; while a turn
            runs with clean answers, only once asked for. */}
        {filesHost === null && (!live || evidence?.filesOpen || evidence?.request?.tab === 'diff') && <FileChanges />}
        {p.footer}
      </div>
    </div>
  );
}
