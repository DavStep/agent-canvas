// The agents' plan tools (docs/plans.md): set_plan posts the short checklist the owner sees on the
// board and in the chat before work is handed out; update_plan links steps to chats, adds, renames
// or skips them, and reads the plan back with each step's live status. A project orchestrator and
// the canvas agent each have one current plan, kept by the PlanStore under their own chat id.
// Both tools are `safe`: they change only what the board shows, never a chat.
import { z } from 'zod';
import {
  MAX_PLAN_TITLE, MAX_STEP_TITLE, MAX_STEPS, nextStepId, planText, planView, SET_STATUSES,
  type BoardPlan, type PlanContext, type PlanStep, type SetStatus,
} from '../../shared/plans.ts';
import type { CanvasApi, CanvasTool, define as Define } from '../agent/tools.ts';

/** What the tools need of the app: the store, and what the steps' statuses are read from. */
export interface PlansApi {
  get(owner: string): BoardPlan | undefined;
  put(plan: BoardPlan): void;
  remove(owner: string): boolean;
  context(): PlanContext;
  now(): number;
}

// link_sessions and update_plan are separate calls. Only a wait submitted by
// this plan's own thread can rebind an explicit update to the same worker.
const waits = new WeakMap<BoardPlan, Map<string, string>>();
export function rememberWait(api: PlansApi, owner: string, chat: string, run: { id: string }) {
  const plan = api.get(owner);
  if (!plan) return;
  const pending = waits.get(plan) ?? new Map();
  pending.set(chat, run.id);
  waits.set(plan, pending);
}

function recordedQueue(ctx: PlanContext, chat: string | undefined): PlanStep['queue'] {
  if (!chat?.startsWith('plan:')) return undefined;
  const run = ctx.runs?.find(r => r.id === chat.slice(5));
  return run && { id: run.id, after: run.edges.map(e => e.from), mode: run.mode };
}

const stepTitle = z.string().trim().min(1).max(MAX_STEP_TITLE);
const chatArg = z.string().trim().min(1).describe('The chat that carries it: a chat id, or the plan:<id> create_chat gave a queued chat');

/** The `step` argument create_chat, continue_chat and start_task take. */
export const stepArg = z.string().trim().min(1).max(8).optional()
  .describe('The id of the step in your plan (set_plan) that this work carries: the step then follows this chat\'s status on the board.');

/** A prompt from before the plan or handoff may still be visible on a busy reused chat.
    Only backdate the link when the prompt is new enough. */
export function linkTime(ctx: PlanContext, chat: string, planAt: number, now: number): number {
  const s = ctx.sessions.find((x) => x.id === chat);
  if (!s) return now;
  const prompt = s.lastPromptAt;
  if (s.state === 'working' && (prompt ?? s.stateSince) >= planAt) return Math.min(now, prompt ?? s.stateSince);
  if (prompt !== undefined && prompt >= planAt) return Math.min(now, prompt);
  return now;
}

/** Links a step of `owner`'s plan to the chat now carrying it. Answers with a note for the tool's
    answer, on its own line, as the handoff readers take a create_chat id from the first (shared/delegation.ts). */
export function linkStep(plans: PlansApi | undefined, owner: string | null, step: string | undefined, chat: string | null, at?: number, queue?: PlanStep['queue'], assignmentId?: string): string {
  if (!plans || !owner || step === undefined) return '';
  const plan = plans.get(owner);
  if (!plan) return '\nNo plan to link the step to: post one with set_plan.';
  if (!plan.steps.some((s) => s.id === step)) return `\nYour plan has no step ${step}: update_plan lists them.`;
  if (chat === null) return `\nStep ${step} is not linked: link it with update_plan once its chat has an id.`;
  const now = plans.now();
  const ctx = plans.context();
  const id = followed(ctx, chat);
  const linkedAt = at ?? linkTime(ctx, id, plan.createdAt, now);
  plans.put({ ...plan, updatedAt: now, steps: plan.steps.map((s) => (s.id === step ? { ...s, source: undefined, assignmentId, queue: queue ?? recordedQueue(ctx, chat), chat: id, linkedAt, set: s.set === 'skipped' ? undefined : s.set } : s)) });
  return `\nStep ${step} of your plan now follows this chat.`;
}

/** The chat a create_chat or start_task answer names: a bare id, plan:<run>, or "chat id is X". */
export function chatInAnswer(text: string): string | null {
  const plan = /\bplan:[\w-]+/.exec(text);
  if (plan) return plan[0];
  const id = /\bchat id is (\S+?)\.?(?:\s|$)/.exec(text);
  if (id) return id[1]!;
  const first = text.trim().split(/\s/, 1)[0] ?? '';
  return /^[\w:.-]{6,}$/.test(first) && !first.endsWith('.') ? first : null;
}

/** The chat to link: a queued plan:<run> that already started is linked as the chat it became. */
const followed = (ctx: PlanContext, chat: string): string => ctx.resolve?.(chat) ?? chat;

/** The plan read back, each step from its chat; a queued chat that started reads as the one it became. */
const read = (plans: PlansApi, plan: BoardPlan): string => {
  const ctx = plans.context();
  const steps = plan.steps.map((s) => (s.chat ? { ...s, chat: followed(ctx, s.chat) } : s));
  const ownerChecks = ctx.plans?.find(p => p.owner === plan.owner && p.createdAt === plan.createdAt)?.ownerChecks;
  return planText(planView({ ...plan, steps, ownerChecks }, ctx), steps);
};

export function planTools(define: typeof Define, deps: {
  plans(api: CanvasApi): PlansApi | undefined;
  /** The chat calling: the orchestrator's or the canvas agent's id; null when it has none yet. */
  owner(api: CanvasApi): string | null;
  /** How it hands a step its chat, for the descriptions. */
  dispatch: string;
}): CanvasTool[] {
  const need = (api: CanvasApi): { plans: PlansApi; owner: string } => {
    const plans = deps.plans(api);
    if (!plans) throw new Error('Plans are not available here.');
    const owner = deps.owner(api);
    if (!owner) throw new Error('This conversation has no chat id yet, so it cannot hold a plan.');
    return { plans, owner };
  };
  return [
    define({
      name: 'set_plan',
      description: `Posts your plan for the owner's request before you hand out the work: a short checklist the owner sees on the board and at the foot of your chat, each step with a status glyph. It replaces your previous plan. Give 2–${MAX_STEPS} steps, each a one-line title in the owner's words (what gets done, not how). Link a step to the chat carrying it by passing \`step\` to ${deps.dispatch}, or \`chat\` here: a linked step's status then follows that chat by itself (to do, in progress, needs you, done, failed, blocked), never your word. Answers with the steps' ids.`,
      shape: {
        title: z.string().trim().min(1).max(MAX_PLAN_TITLE).describe('What the plan is for, in a few words'),
        steps: z.array(z.object({ title: stepTitle, chat: chatArg.optional() })).min(1).max(MAX_STEPS),
      },
      safe: true,
      handler: async (api, args) => {
        const { plans, owner } = need(api);
        const now = plans.now();
        const ctx = plans.context();
        const steps: PlanStep[] = args.steps.map((s, i) => ({
          id: String(i + 1), title: s.title, ...(s.chat ? { queue: recordedQueue(ctx, s.chat), chat: followed(ctx, s.chat), linkedAt: linkTime(ctx, followed(ctx, s.chat), now, now) } : {}),
        }));
        const plan: BoardPlan = { owner, title: args.title, steps, createdAt: now, updatedAt: now };
        plans.put(plan);
        return { isError: false, text: `${read(plans, plan)}\nThe owner sees it on the board. Pass \`step\` to ${deps.dispatch} as you hand each step out.` };
      },
    }),
    define({
      name: 'update_plan',
      description: `Changes your plan as the work goes: link a step to its chat (\`chat\`; null unlinks), rename it, add steps (leave out \`id\`), or set the status of a step no chat carries (pending, active, done; skipped also for a linked step you dropped). A linked step's status comes from its chat, so you never mark it done. \`clear: true\` takes the plan off the board. With no changes it reads the plan back, each step with its live status.`,
      shape: {
        title: z.string().trim().min(1).max(MAX_PLAN_TITLE).optional(),
        steps: z.array(z.object({
          id: z.string().trim().min(1).max(8).optional().describe('The step to change; leave out to add a new step'),
          title: stepTitle.optional(),
          chat: chatArg.nullable().optional(),
          status: z.enum(SET_STATUSES as [SetStatus, ...SetStatus[]]).optional(),
        })).max(MAX_STEPS).optional(),
        clear: z.boolean().optional(),
      },
      safe: true,
      handler: async (api, args) => {
        const { plans, owner } = need(api);
        if (args.clear) return { isError: false, text: plans.remove(owner) ? 'Took your plan off the board.' : 'You have no plan on the board.' };
        const plan = plans.get(owner);
        if (!plan) return { isError: true, text: 'You have no plan yet: post one with set_plan.' };
        const now = plans.now();
        const ctx = plans.context();
        let steps = [...plan.steps];
        for (const change of args.steps ?? []) {
          if (change.id === undefined) {
            if (!change.title) return { isError: true, text: 'A new step needs a title.' };
            if (steps.length >= MAX_STEPS) return { isError: true, text: `A plan has at most ${MAX_STEPS} steps.` };
            const chat = change.chat ? followed(ctx, change.chat) : undefined;
            steps.push({ id: nextStepId(steps), title: change.title, ...(chat ? { queue: recordedQueue(ctx, change.chat ?? undefined), chat, linkedAt: linkTime(ctx, chat, plan.createdAt, now) } : {}),
              ...(change.status && (!chat || change.status === 'skipped') ? { set: change.status } : {}) });
            continue;
          }
          const at = steps.findIndex((s) => s.id === change.id);
          if (at < 0) return { isError: true, text: `Your plan has no step ${change.id}. Its steps: ${steps.map((s) => s.id).join(', ')}.` };
          let step = { ...steps[at]! };
          if (change.title) step.title = change.title;
          if (change.chat === null) { delete step.chat; delete step.linkedAt; delete step.queue; delete step.assignmentId; delete step.source; }
          else if (change.chat !== undefined) {
            const chat = followed(ctx, change.chat);
            const wait = waits.get(plan)?.get(chat);
            const run = wait && ctx.runs?.find(r => r.id === wait && r.by === 'agent' && r.target.kind === 'session' && r.target.id === chat);
            const queue = recordedQueue(ctx, run ? 'plan:' + run.id : change.chat);
            if (chat !== step.chat || (queue && queue.id !== step.queue?.id)) {
              // Several steps can explicitly follow the same marked dispatch.
              const siblings = steps.filter(s => s.chat === chat && s.assignmentId && !s.source && !s.queue &&
                ctx.workerAssignments?.some(a => a.id === s.assignmentId && a.worker === chat && a.origin === owner &&
                  !a.superseded && a.operation?.id === plan.operation?.id && a.at >= plan.createdAt));
              const sibling = !queue && siblings.length && siblings.every(s => s.assignmentId === siblings[0]!.assignmentId)
                ? siblings[0] : undefined;
              step = { ...step, source: undefined, assignmentId: sibling?.assignmentId, queue, chat,
                linkedAt: (run ? run.createdAt : sibling?.linkedAt) ?? linkTime(ctx, chat, Math.max(plan.createdAt, step.linkedAt ?? 0), now) };
            }
          }
          if (change.status !== undefined) {
            if (step.chat && change.status !== 'skipped') {
              return { isError: true, text: `Step ${step.id} follows its chat, so its status comes from the chat. Only "skipped" can be set on a linked step.` };
            }
            step.set = change.status;
          }
          steps[at] = step;
        }
        const next: BoardPlan = { ...plan, ...(args.title ? { title: args.title } : {}), steps, updatedAt: (args.steps?.length || args.title) ? now : plan.updatedAt };
        if (next !== plan && (args.steps?.length || args.title)) plans.put(next);
        return { isError: false, text: read(plans, next) };
      },
    }),
  ];
}
