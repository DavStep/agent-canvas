// Board plans: the short checklist an orchestrator (or the canvas agent) posts before it hands
// work out, so the owner sees the steps and how each stands at a glance (docs/plans.md).
//
//   ✓ Analyse what Claude's planning is      Done
//   ◐ Build the plan tool                    In progress
//   ○ Merge and screenshot                   To do
//
// The agent writes the steps and links each to the chat (or the queued plan:<run>) that carries
// it. A linked step's status is never the agent's word: it is read from that chat, live, by
// stepStatus below (pending, in progress, needs you, done, failed, blocked). Only a step no chat
// carries takes a status from the agent. Pure, no `node:` imports: main, the tools and the page
// share it.
import { boardChatKind, infraResult, type ChatKind } from './chatKind.ts';
import type { RunView } from './runs.ts';
import type { SessionView } from './types.ts';
import { isPlanId, runOfPlan } from './runs.ts';
import { outcomeText } from './outcome.ts';

export const MAX_STEPS = 12;
export const MAX_STEP_TITLE = 100;
export const MAX_PLAN_TITLE = 80;

/** What an agent may say of a step itself. 'skipped' holds for a linked step too; the others only
    for a step no chat carries. */
export type SetStatus = 'pending' | 'active' | 'done' | 'skipped';
export const SET_STATUSES: readonly SetStatus[] = ['pending', 'active', 'done', 'skipped'];

export interface PlanStep {
  /** "1", "2", …: stable for the plan's life, so the agent can name a step. */
  id: string;
  title: string;
  /** The chat carrying it: a session id, or plan:<run> for one queued to start later. */
  chat?: string;
  /** When the work was handed to that chat (epoch ms): a turn that ended before it is not this step's. */
  linkedAt?: number;
  /** What the agent said of it (SetStatus). Ignored, except 'skipped', while a chat carries it. */
  set?: SetStatus;
}

export interface BoardPlan {
  /** The chat that posted it: a project orchestrator's, or the canvas agent's. */
  owner: string;
  title: string;
  steps: PlanStep[];
  createdAt: number;
  updatedAt: number;
}

export type StepStatus = 'pending' | 'active' | 'needs_you' | 'done' | 'failed' | 'blocked' | 'skipped';

export const STATUS_WORD: Record<StepStatus, string> = {
  pending: 'To do', active: 'In progress', needs_you: 'Needs you', done: 'Done', failed: 'Failed', blocked: 'Blocked', skipped: 'Skipped',
};

export interface StepView {
  chatKind?: ChatKind;
  id: string;
  title: string;
  status: StepStatus;
  /** The status in words, a little more precise than STATUS_WORD where the chat says more ("Interrupted", "Queued"). */
  word: string;
  /** Why, in one line: the chat's outcome, what it waits for. */
  detail?: string;
  /** The chat to open for it, when one is on the canvas. */
  chat?: string;
}

export interface PlanView {
  owner: string;
  title: string;
  steps: StepView[];
  /** Done and skipped steps, of all of them. */
  done: number;
  total: number;
  /** The plan as one status: what most needs the owner first. */
  status: StepStatus;
  updatedAt: number;
}

export interface PlanContext {
  sessions: readonly SessionView[];
  runs?: readonly RunView[];
  plans?: readonly BoardPlan[];
}

/** A plan posted this long before the step it stands under was linked still counts as its own. */
const NESTED_GRACE_MS = 5_000;
/** A prompt this long before the link still counts as the step's (the link is made just after it is sent). */
const PROMPT_GRACE_MS = 2_000;
/** Plans inside plans, and handoffs inside handoffs, are followed this deep. */
const MAX_DEPTH = 3;

/** What a set of step statuses adds up to, most urgent first: needs you, failed, blocked; then
    done when every step is done or skipped; in progress once anything has started. */
export function rollup(statuses: readonly StepStatus[]): StepStatus {
  if (statuses.length === 0) return 'pending';
  for (const s of ['needs_you', 'failed', 'blocked'] as const) if (statuses.includes(s)) return s;
  if (statuses.every((s) => s === 'done' || s === 'skipped')) return statuses.every((s) => s === 'skipped') ? 'skipped' : 'done';
  if (statuses.some((s) => s === 'active' || s === 'done')) return 'active';
  return 'pending';
}

type Read = Omit<StepView, 'id' | 'title'>;

/** How the work a chat was handed at `since` stands, from the chat itself. */
function chatStatus(ctx: PlanContext, id: string, since: number, depth: number): Read {
  let chatId = id;
  if (isPlanId(id)) {
    const run = ctx.runs?.find((r) => r.id === runOfPlan(id));
    if (!run) return { status: 'blocked', word: 'Blocked', detail: 'Its queued chat is no longer in the queue' };
    const kind = run.target.kind === 'new' && boardChatKind({ name: run.target.title ?? '', lastPrompt: run.prompt, chatKind: run.target.chatKind });
    const presentation = kind === 'infra' ? { chatKind: kind } as const : {};
    if (run.status === 'started' && run.startedId) chatId = run.startedId;
    else if (run.status === 'blocked') return { ...presentation, status: 'blocked', word: 'Blocked', detail: run.reason };
    else if (run.status === 'starting') return { ...presentation, status: 'active', word: 'Starting' };
    else return { ...presentation, status: 'pending', word: run.status === 'queued' ? 'Queued' : 'Waiting', detail: run.reason };
  }
  const s = ctx.sessions.find((x) => x.id === chatId);
  if (!s) return { status: 'pending', word: STATUS_WORD.pending, detail: 'Its chat is not on the canvas' };
  const kind = boardChatKind(s);
  const open = { chat: s.id, ...(kind === 'infra' && { chatKind: kind }) };
  if (s.interruption) {
    const why = s.interruption.kind === 'limit' ? 'Usage limit' : s.interruption.kind === 'killed' ? 'Its process ended' : 'An error';
    return { ...open, status: 'failed', word: 'Interrupted', detail: `${why}: continue or abort it in its chat` };
  }
  // Its latest prompt came before the work was handed over: the step's message still waits in
  // its queue, behind a turn that is not this step's.
  const fresh = s.lastPromptAt === undefined || s.lastPromptAt >= since - PROMPT_GRACE_MS;
  if (s.state === 'working') {
    return fresh ? { ...open, status: 'active', word: STATUS_WORD.active, ...(s.activity ? { detail: s.activity } : {}) }
      : { ...open, status: 'pending', word: 'Queued', detail: 'After the turn it is in' };
  }
  if (s.state === 'needs_you' && s.need !== 'reply') {
    return { ...open, status: 'needs_you', word: s.need === 'permission' ? 'Needs approval' : s.need === 'question' ? 'Has a question' : STATUS_WORD.needs_you };
  }
  const finished = (s.state === 'idle' || s.state === 'needs_you') && s.stateSince >= since && fresh;
  if (!finished) return { ...open, status: 'pending', word: s.state === 'unknown' ? STATUS_WORD.pending : 'Not started' };
  if (s.outcome?.kind === 'blocked') return { ...open, status: 'blocked', word: 'Blocked', detail: outcomeText(s.outcome) };
  const result = kind === 'infra' && infraResult(s);
  if (result) return { ...open, ...result };
  // The chat posted its own plan for this work: the step stands as that plan does.
  if (depth < MAX_DEPTH) {
    const own = ctx.plans?.find((p) => p.owner === s.id && p.createdAt >= since - NESTED_GRACE_MS);
    if (own) {
      const v = planView(own, ctx, depth + 1);
      return { ...open, status: v.status, word: `${STATUS_WORD[v.status]} · ${v.done} of ${v.total}` };
    }
    // It handed the work on: the step stands as the chats it went to do.
    const handed = (s.handoffs ?? []).filter((h): h is { id: string; name: string | null } => h.id !== null && h.id !== s.id);
    if (handed.length > 0) {
      const status = rollup(handed.map((h) => chatStatus(ctx, h.id, since, depth + 1).status));
      return { ...open, status, word: status === 'done' ? STATUS_WORD.done : `${STATUS_WORD[status]} · handed on` };
    }
  }
  return { ...open, status: 'done', word: STATUS_WORD.done, ...(s.outcome ? { detail: outcomeText(s.outcome) } : {}) };
}

/** One step as the owner sees it now. */
export function stepStatus(step: PlanStep, ctx: PlanContext, depth = 0): StepView {
  const base = { id: step.id, title: step.title };
  if (step.set === 'skipped') return { ...base, status: 'skipped', word: STATUS_WORD.skipped, ...(step.chat && !isPlanId(step.chat) ? { chat: step.chat } : {}) };
  if (!step.chat) {
    const status: StepStatus = step.set ?? 'pending';
    return { ...base, status, word: STATUS_WORD[status] };
  }
  return { ...base, ...chatStatus(ctx, step.chat, step.linkedAt ?? 0, depth) };
}

/** A plan with every step's status read from its chat, and what it adds up to. */
export function planView(plan: BoardPlan, ctx: PlanContext, depth = 0): PlanView {
  const steps = plan.steps.map((st) => stepStatus(st, ctx, depth));
  const statuses = steps.map((s) => s.status);
  return {
    owner: plan.owner, title: plan.title, steps,
    done: statuses.filter((s) => s === 'done' || s === 'skipped').length, total: steps.length,
    status: rollup(statuses), updatedAt: plan.updatedAt,
  };
}

/** Each owner's plan, read: for the board and the chats. */
export function planViews(ctx: PlanContext): Map<string, PlanView> {
  return new Map((ctx.plans ?? []).map((p) => [p.owner, planView(p, ctx)]));
}

/** The plan as the agent reads it back: one line a step, with its id, status and chat. */
export function planText(view: PlanView, chats: readonly PlanStep[] = []): string {
  const glyph: Record<StepStatus, string> = { done: '✓', active: '▸', pending: '○', needs_you: '!', failed: '✕', blocked: '⊘', skipped: '–' };
  const lines = view.steps.map((s) => {
    const link = chats.find((c) => c.id === s.id)?.chat;
    return `${glyph[s.status]} ${s.id}. ${s.title} — ${s.word}${s.detail ? ` (${s.detail})` : ''}${link ? ` [chat ${link}]` : ''}`;
  });
  return [`Plan "${view.title}": ${view.done} of ${view.total} done.`, ...lines].join('\n');
}

/** The id the next step added gets. */
export const nextStepId = (steps: readonly PlanStep[]): string =>
  String(steps.reduce((m, s) => Math.max(m, Number.parseInt(s.id, 10) || 0), 0) + 1);
