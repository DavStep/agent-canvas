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
import { activationReasons, isTarget } from './activation.ts';
import { withOwnerCheck, type OwnerCheck, type ReviewAction } from './planReview.ts';
import { boardChatKind, infraResult, type ChatKind } from './chatKind.ts';
import { readBrief } from './brief.ts';
import type { RunView } from './runs.ts';
import type { SessionView } from './types.ts';
import { isPlanId, runOfPlan } from './runs.ts';
import { OUTCOME_LABELS, outcomeText, whereLabel, type Outcome, type OutcomeWhere } from './outcome.ts';

export const MAX_STEPS = 12;
export const MAX_STEP_TITLE = 100;
export const MAX_PLAN_TITLE = 80;

/** What an agent may say of a step itself. 'skipped' holds for a linked step too; the others only
    for a step no chat carries. */
export type SetStatus = 'pending' | 'active' | 'done' | 'skipped';
export const SET_STATUSES: readonly SetStatus[] = ['pending', 'active', 'done', 'skipped'];

export interface PlanStep {
  assignmentId?: string;
  /** Proven by the posting turn and provider history. A coordinator can have
      moved on to another operation by the time its worker finishes. */
  source?: { origin: string; operation: string; worker: string; turn: string;
    queued?: { id: string; completedAt: number; outcome: Outcome; checked: boolean } };
  /** "1", "2", …: stable for the plan's life, so the agent can name a step. */
  id: string;
  title: string;
  /** The chat carrying it: a session id, or plan:<run> for one queued to start later. */
  chat?: string;
  /** When the work was handed to that chat (epoch ms): a turn that ended before it is not this step's. */
  linkedAt?: number;
  /** Last recorded dependencies for this exact queued assignment, retained after it starts. */
  queue?: { id: string; after: string[]; mode: 'all' | 'any' };
  /** What the agent said of it (SetStatus). Ignored, except 'skipped', while a chat carries it. */
  set?: SetStatus;
}

export interface BoardPlan {
  /** Joined from the private owner store for display and plan readback only. */
  ownerChecks?: readonly OwnerCheck[];
  operation?: import('./operations.ts').OperationRef;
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
  missingStage?: Stage;
  review?: ReviewAction;
  checkedAt?: number;
  /** A later submission in the same worker owns its current card. */
  superseded?: true;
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
  /** Completion time of the installer turn, to exclude later work on its card. */
  installerTurnAt?: number;
  /** When it became done or skipped (epoch ms): its chat's turn end, or the plan's last change. */
  settledAt?: number;
}

export interface PlanView {
  createdAt: number;
  owner: string;
  title: string;
  steps: StepView[];
  /** Done and skipped steps, of all of them. */
  done: number;
  total: number;
  /** The plan as one status: what most needs the owner first. */
  status: StepStatus;
  updatedAt: number;
  /** Every step done or skipped: when the last of them settled. Absent while any is open, failed or blocked. */
  settledAt?: number;
}

export interface PlanContext {
  /** Owner acknowledgement must never release an automated dependency. */
  automatedOnly?: boolean;
  workerAssignments?: readonly import('./types.ts').WorkerAssignment[];
  sessions: readonly SessionView[];
  runs?: readonly RunView[];
  plans?: readonly BoardPlan[];
  /** The queued chat a plan:<run> started as (the run queue's receipt, RunStore.resolvePlan); the
      id itself while it has not started or is not known. Main has it; the page reads plans main
      already resolved. */
  resolve?: (id: string) => string;
  /** The version of the app this Mac runs (an installed build's own, app.getVersion()); absent in a
      development build or demo. An older version contradicts an installation claim. */
  appVersion?: string;
}

/** A plan posted this long before the step it stands under was linked still counts as its own. */
const NESTED_GRACE_MS = 5_000;
/** A prompt this long before the link still counts as the step's (the link is made just after it is sent). */
const PROMPT_GRACE_MS = 2_000;
/** Plans inside plans, and handoffs inside handoffs, are followed this deep. */
const MAX_DEPTH = 3;

// ── What a step needs of its chat's outcome ──────────────────────────────────────────────────
// A finished turn is not by itself the step done: "Release and install" is done only when the
// chat's outcome says Installed, not Released; "Build the picker" not when the turn only planned.
// Read from the step's title, in the words agents write plan steps in.

type Stage = 'main' | 'released' | 'installed';
const STAGE_RANK: Record<OutcomeWhere['at'], number> = { branch: 0, main: 1, released: 2, installed: 3 };
const STAGE_PENDING: Record<Stage, string> = { main: 'merge pending', released: 'release pending', installed: 'install pending' };
const STAGE_SAID: Record<Stage, string> = { main: 'merged to main', released: 'released', installed: 'installed' };

export interface StepNeeds {
  /** Where the work must have got to: merged to main, released, installed. */
  stage?: Stage;
  /** A check passed (the outcome is Changed · verified, or a reported check passed). */
  verified?: boolean;
  /** Files changed (not Planned only or Answer only). */
  changed?: boolean;
}

const INSTALL = /\b(?:re)?install(?:ing)?\b|\bupdate(?:-app| (?:the |this )?app)\b(?!\s+(?:icon|settings|button|menu)\b)/;
const RELEASE = /\b(?:release|publish|tag)\b(?!\s+notes?\b)/;
const MERGE = /\bmerge\b|\b(?:push|land)(?:ed)?\b.*\bmain\b|\b(?:on|onto|into|to) main\b/;
const VERIFY = /^(?:verify|validate|test|retest|check|recheck|run (?:the |all )?(?:release )?(?:tests?|checks?|typecheck))\b/;
const CHANGE = /^(?:build|fix|implement|add|make|change|update|refactor|rewrite|remove|delete|wire|port|migrate|apply|restyle|roll out|ship|create|move|rename|replace|redesign|polish)\b/;

// Titles include the saved first line of an infrastructure brief. A later
// stage can be the purpose of a check. Remove just that phrase so a second,
// explicit action ("verify for release, then publish") still sets a gate.
const CHECK_CONTEXT = /\b(?:verify|validate|recheck|checks?|tests?|retest|verification|regressions?|typecheck)\b/;
const FUTURE_STAGE = /\b(?:for|before|ahead of|prior to)\s+(?:(?:an?|the|this)\s+)?(?:(?:next|upcoming)\s+)?(?:release|install|merge(?: (?:to|into) main)?)\b/g;
const CHECK_SUBJECT = /\b(verify|validate|test|retest|check|recheck|run)\s+(?:(?:the|a|all)\s+)?release\s+(?:candidate|readiness|tests?|checks?|typecheck)\b/g;
const STAGE_ACTION = String.raw`(?:release|publish|push|tag|install|merge|update-app)\b(?: (?:to|into) main)?`;
const PROHIBITED = new RegExp(String.raw`\b(?:do not|don['’]t|never|without)\s+(?:an? |the )?${STAGE_ACTION}(?:(?:,\s*(?:(?:and|or)\s+)?|\s+(?:and|or)\s+)${STAGE_ACTION})*`, 'g');

/** What a step's title asks of the turn that carries it. */
export function stepNeeds(title: string): StepNeeds {
  const t = title.trim().toLowerCase();
  let actions = t.replace(PROHIBITED, '').replace(CHECK_SUBJECT, '$1');
  const check = actions.search(CHECK_CONTEXT);
  if (check >= 0) {
    actions = actions.slice(0, check) + actions.slice(check).replace(FUTURE_STAGE, '');
  }
  const stage: Stage | undefined = INSTALL.test(actions) ? 'installed' : RELEASE.test(actions) ? 'released' : MERGE.test(actions) ? 'main' : undefined;
  return { ...(stage ? { stage } : {}), ...(VERIFY.test(t) ? { verified: true } : {}), ...(CHANGE.test(t) ? { changed: true } : {}) };
}

/** a < b: negative; a > b: positive; null when either is not a version ("v0.1.10", "0.1.9"). */
export function compareVersions(a: string, b: string): number | null {
  const parts = (v: string) => /^v?(\d+)\.(\d+)(?:\.(\d+))?/i.exec(v.trim())?.slice(1).map((n) => Number(n ?? 0));
  const x = parts(a); const y = parts(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return 0;
}

/** Whether outcomes reach a stage; when they do not, how far they got, in words.
    An older running version contradicts an install claim. A version match alone
    cannot upgrade a release to an installation. */
function stageShort(stage: Stage, outcomes: readonly (Outcome | undefined)[], appVersion?: string): Read | null {
  const wheres = outcomes.flatMap((o) => (o?.where ? [o.where] : []));
  const best = wheres.sort((a, b) => STAGE_RANK[b.at] - STAGE_RANK[a.at])[0];
  const version = versionOf(best);
  if (stage === 'installed' && appVersion && best && version) {
    const runs = compareVersions(appVersion, version);
    if (runs !== null && runs >= 0 && best.at === 'released') {
      return { status: 'blocked', word: 'Activation unconfirmed', detail: activationReasons.missing };
    }
    if (runs !== null && runs < 0) {
      return { status: 'pending', word: `${best.at === 'installed' ? `Staged ${version}` : whereLabel(best)} · ${STAGE_PENDING.installed}`,
        detail: `This Mac still runs v${appVersion.replace(/^v/i, '')}` };
    }
  }
  if (best && STAGE_RANK[best.at] >= STAGE_RANK[stage]) return null;
  if (best) return { status: 'pending', word: `${whereLabel(best)} · ${STAGE_PENDING[stage]}`, detail: `The step needs it ${STAGE_SAID[stage]}` };
  if (stage === 'installed') return { status: 'blocked', word: 'Activation unconfirmed', detail: activationReasons.missing };
  return { missingStage: stage, status: 'needs_you', word: 'Needs check', detail: `Its turn finished without saying it was ${STAGE_SAID[stage]}` };
}

/** The version a release or install outcome names. */
function versionOf(where: OutcomeWhere | undefined): string | null {
  return where?.at === 'released' || where?.at === 'installed' ? where.version : null;
}

/** A finished turn read against what the step needs: `done` when its outcome satisfies the step,
    else how far it got ("Released v0.1.9 · install pending") or Needs check. */
function satisfied(needs: StepNeeds, outcome: Outcome | undefined, done: Read, checkPassed = false, appVersion?: string): Read {
  if (needs.stage) {
    const short = stageShort(needs.stage, [outcome], appVersion);
    if (short) return { ...short, ...(done.chat ? { chat: done.chat } : {}), ...(done.chatKind ? { chatKind: done.chatKind } : {}) };
    done = { ...done, word: whereLabel(outcome!.where!) };
  }
  const keep = { ...(done.chat ? { chat: done.chat } : {}), ...(done.chatKind ? { chatKind: done.chatKind } : {}) };
  if (needs.verified && !checkPassed && outcome?.kind !== 'verified') {
    const detail = 'No passing check recorded after the last change. Retry verification on this step.';
    return { ...keep, status: 'needs_you', word: 'Needs check', detail: outcome ? `${outcomeText(outcome)} · ${detail}` : detail };
  }
  if (needs.changed && (outcome?.kind === 'planned' || outcome?.kind === 'answer')) {
    return { ...keep, status: 'needs_you', word: 'Needs check', detail: `Finished turn · ${OUTCOME_LABELS[outcome.kind]}: nothing changed` };
  }
  return done;
}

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
function chatStatus(ctx: PlanContext, id: string, since: number, depth: number, needs: StepNeeds = {}): Read {
  // A queued chat that started reads as the chat it became, though the run has left the queue.
  let chatId = isPlanId(id) && ctx.resolve ? ctx.resolve(id) : id;
  if (isPlanId(chatId)) {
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
  if (s.stopped && s.state === 'idle' && !s.need) return { ...open, status: 'pending', word: 'Stopped' };
  const finished = (s.state === 'idle' || s.state === 'needs_you') && s.stateSince >= since && fresh;
  if (!finished) return { ...open, status: 'pending', word: s.state === 'unknown' ? STATUS_WORD.pending : 'Not started' };
  if (s.outcome?.kind === 'blocked') return { ...open, status: 'blocked', word: 'Blocked', detail: outcomeText(s.outcome) };
  // A coordinator can finish its planning response before the first live
  // worker card or nested checklist reaches the snapshot.
  if (s.outcome?.kind === 'planned' && ctx.workerAssignments?.some(a => a.origin === s.id &&
      a.at >= since && a.at <= s.stateSince && a.working && a.outcome === 'pending' && !a.superseded)) {
    return { ...open, status: 'active', word: STATUS_WORD.active };
  }
  const ended = { settledAt: s.stateSince };
  const result = kind === 'infra' && infraResult(s);
  if (result) {
    if (result.status !== 'done') return { ...open, ...result };
    // An operation's own result ("Released v0.1.9", "Tests passed") is the step done only when it
    // is what the step needs, and what the operation itself was for: an install chat under "Ship it".
    const { checkPassed, ...reported } = result;
    return satisfied(withStage(needs, stepNeeds(chatLabel(s)).stage), s.outcome, { ...open, ...reported, ...ended }, checkPassed, ctx.appVersion);
  }
  // The chat posted its own plan for this work: the step stands as that plan does.
  if (depth < MAX_DEPTH) {
    const own = ctx.plans?.find((p) => p.owner === s.id && p.createdAt >= since - NESTED_GRACE_MS);
    if (own) {
      const v = planView(own, ctx, depth + 1);
      return { ...open, status: v.status, word: `${STATUS_WORD[v.status]} · ${v.done} of ${v.total}`, ...(v.settledAt !== undefined ? { settledAt: v.settledAt } : {}) };
    }
    // It handed the work on: the step stands as the chats it went to do.
    const handed = (s.handoffs ?? []).filter((h): h is { id: string; name: string | null } => h.id !== null && h.id !== s.id);
    if (handed.length > 0) {
      const reads = handed.map((h) => chatStatus(ctx, h.id, since, depth + 1));
      const status = rollup(reads.map((r) => r.status));
      if (status === 'done' && needs.stage) {
        // Done, as the chats it went to say: but only as far as the furthest of them got.
        const outcomes = handed.map((h) => ctx.sessions.find((x) => x.id === h.id)?.outcome);
        const short = stageShort(needs.stage, outcomes, ctx.appVersion);
        if (short) return { ...open, ...short };
      }
      const at = Math.max(...reads.map((r) => r.settledAt ?? 0));
      return { ...open, status, word: status === 'done' ? STATUS_WORD.done : `${STATUS_WORD[status]} · handed on`, ...(status === 'done' && at > 0 ? { settledAt: at } : {}) };
    }
  }
  return satisfied(needs, s.outcome, { ...open, status: 'done', word: STATUS_WORD.done, ...ended, ...(s.outcome ? { detail: outcomeText(s.outcome) } : {}) }, false, ctx.appVersion);
}

/** What a chat is called: its brief's title, else its name. */
function chatLabel(s: Pick<SessionView, 'name' | 'lastPrompt'>): string {
  return readBrief(s.lastPrompt ?? '').mark?.title || s.name;
}

/** Needs, asking at least `stage`. */
function withStage(needs: StepNeeds, stage: Stage | undefined): StepNeeds {
  if (!stage || (needs.stage && STAGE_RANK[needs.stage] >= STAGE_RANK[stage])) return needs;
  return { ...needs, stage };
}

/** One step as the owner sees it now. */
export function stepStatus(step: PlanStep, ctx: PlanContext, depth = 0, owner?: string, plan?: BoardPlan): StepView {
  const view = automatedStep(step, ctx, depth, owner);
  if (ctx.automatedOnly || view.word !== 'Needs check') return view;
  const posted = plan ?? ctx.plans?.find(p => p.owner === owner);
  return posted ? withOwnerCheck(posted, step, view, ctx, receiptFor(step, ctx, owner)) : view;
}

function receiptFor(step: PlanStep, ctx: PlanContext, owner?: string) {
  const chat = step.chat && (ctx.resolve?.(step.chat) ?? step.chat);
  const key = step.assignmentId ?? step.queue?.id;
  const source = step.source;
  return key ? ctx.workerAssignments?.find(a => a.id === key && (source
    ? (chat === source.worker || chat === source.origin) && a.worker === source.worker &&
      a.origin === source.origin && a.operation?.id === source.operation
    : a.worker === chat && (!owner || a.origin === owner))) : undefined;
}

function automatedStep(step: PlanStep, ctx: PlanContext, depth: number, owner?: string): StepView {
  const base = { id: step.id, title: step.title };
  if (step.set === 'skipped') return { ...base, status: 'skipped', word: STATUS_WORD.skipped, ...(step.chat && !isPlanId(step.chat) ? { chat: step.chat } : {}) };
  if (!step.chat) {
    const status: StepStatus = step.set ?? 'pending';
    return { ...base, status, word: STATUS_WORD[status] };
  }
  const needs = stepNeeds(step.title);
  const key = step.assignmentId ?? step.queue?.id;
  const chat = ctx.resolve?.(step.chat) ?? step.chat;
  const source = step.source;
  const receipt = receiptFor(step, ctx, owner);
  // A plugin's version is independent of the installed Canvas build.
  const install = step.title + ' ' + (receipt?.title ?? '');
  const version = /\b(?:plugins?|extensions?)\b/i.test(install) && !/\b(?:agent canvas|update-app|app)\b/i.test(install)
    ? undefined : ctx.appVersion;
  // A continuation already names a real chat while it waits behind unrelated work.
  // Follow its own run up to dispatch, even if the chat just finished another turn.
  if (!receipt && !source && step.queue && !isPlanId(chat)) {
    const run = ctx.runs?.find(r => r.id === key && r.target.kind === 'session' && r.target.id === chat);
    if (run && run.status !== 'started') return { ...base, ...chatStatus(ctx, 'plan:' + run.id, 0, depth), chat };
  }
  if (source?.queued && source.queued.id === key && source.worker === chat && (!owner || source.origin === owner)) {
    const { outcome, checked, completedAt } = source.queued;
    if (outcome.kind === 'blocked') return { ...base, chat, status: 'blocked', word: 'Blocked', detail: outcomeText(outcome) };
    return { ...base, ...satisfied(needs, outcome, { chat, status: 'done', word: 'Done', detail: outcomeText(outcome), settledAt: completedAt }, checked, version) };
  }
  if (source && !receipt) return { ...base, chat, status: 'pending', word: 'Unconfirmed', detail: 'No matching assignment recorded' };
  if (receipt) {
    const session = ctx.sessions.find(s => s.id === receipt.worker);
    const open = { ...(session && { chat, chatKind: boardChatKind(session) }), ...(receipt.superseded && { superseded: true as const }) };
    const evidence = receipt.evidence;
    if (receipt.outcome === 'stopped') return { ...base, ...open, status: 'pending', word: 'Stopped' };
    if (receipt.outcome === 'interrupted') return { ...base, ...open, status: 'failed', word: 'Interrupted' };
    if (receipt.outcome === 'blocked') return { ...base, ...open, status: 'blocked', word: 'Blocked', detail: receipt.reason };
    const delegated = session?.handoffs?.length || ctx.plans?.some(p => p.owner === chat && p.createdAt >= (step.linkedAt ?? 0) - NESTED_GRACE_MS);
    if (source && depth < MAX_DEPTH && source.origin === chat) {
      const nested = ctx.plans?.find(p => p.owner === chat && p.operation?.id === source.operation);
      if (nested) {
        const v = planView(nested, ctx, depth + 1);
        if (v.status !== 'done') return { ...base, chat, status: v.status, word: STATUS_WORD[v.status] + ' · ' + v.done + ' of ' + v.total };
      }
    }
    if (evidence && (source || receipt.superseded || !delegated || needs.stage === 'installed')) {
      const report = evidence.report;
      if (report && report.status !== 'done') return { ...base, ...open, ...report };
      const required = open.chatKind === 'infra' ? withStage(needs, stepNeeds(receipt.title ?? '').stage) : needs;
      const activation = evidence.activation;
      if (required.stage === 'installed' && activation && !/\b(?:plugins?|extensions?)\b/i.test(install)) {
        const { phase, target, at } = activation;
        const declared = versionOf(evidence.outcome.where);
        if (phase === 'confirmed' && activation.id && isTarget(target) && at >= receipt.at && at + 1000 > evidence.completedAt &&
          receipt.outcome === 'finished' &&
          (!declared || compareVersions(declared, target.version) === 0)) {
          const outcome: Outcome = { ...evidence.outcome, where: { at: 'installed', version: 'v' + target.version } };
          return { ...base, ...open, ...satisfied(required, outcome, { ...open, status: 'done', word: 'Installed', installerTurnAt: evidence.completedAt,
            detail: `Build ${target.build} · ${target.revision.slice(0, 7)} · running archive verified`, settledAt: at },
            evidence.walkthroughPassed || report?.checkPassed, version) };
        }
        const word = phase === 'waiting' ? 'Waiting for sessions' : phase === 'building' ? 'Building'
          : phase === 'starting' ? 'Starting update' : phase === 'installing' ? 'Restarting' : undefined;
        const detail = phase === 'confirmed' ? activationReasons.missing : activationReasons[phase];
        if (word) return { ...base, ...open, status: 'active', word, detail };
        return { ...base, ...open, status: 'blocked', word: phase === 'put-off' ? 'Update timed out' :
          phase === 'missing' ? 'Activation unconfirmed' : phase === 'mismatch' ? 'Build mismatch' : 'Update stopped', detail };
      }
      // A branch is useful context, but a review has no outstanding merge.
      const branch = !required.stage && evidence.outcome.where?.at === 'branch' && evidence.outcome.where.branch;
      const word = branch ? 'Done' : report?.word ?? 'Done';
      const detail = branch ? outcomeText({ ...evidence.outcome, where: undefined }) + ' · Branch ' + branch : outcomeText(evidence.outcome);
      return { ...base, ...open, ...satisfied(required, evidence.outcome, { ...open, status: 'done', word,
        detail: evidence.walkthroughPassed ? 'Walkthrough checks passed' : detail, settledAt: evidence.completedAt }, evidence.walkthroughPassed || report?.checkPassed, version) };
    }
    // The worker card can still show its preceding answer while the marked turn starts.
    if (!evidence && receipt.outcome === 'pending' && !receipt.superseded && session?.state === 'working' &&
        (source || receipt.working) && !session.interruption) {
      return { ...base, ...open, status: 'active', word: STATUS_WORD.active };
    }
    const idle = !session || (session.state === 'idle' && !session.stopped && !session.interruption) || session.need === 'reply';
    // A fresh attempt's marker can precede the card clearing its previous
    // interruption. Live approval, question and terminal requests still win.
    const resuming = receipt.attemptId && session?.interruption && session.interruption.at <= receipt.at
      && session.need !== 'permission' && session.need !== 'question' && session.need !== 'terminal';
    if (!evidence && (idle || resuming) && !receipt.superseded) {
      if (receipt.outcome === 'permission') return { ...base, ...open, status: 'needs_you', word: 'Needs approval' };
      if (receipt.outcome === 'pending' && receipt.working) return { ...base, ...open, status: 'active', word: STATUS_WORD.active };
    }
    if (!evidence && (receipt.superseded || receipt.outcome === 'unknown' || (receipt.outcome === 'pending' && idle))) {
      return { ...base, ...open, status: 'pending', word: 'Unconfirmed', detail: 'No completed turn recorded for this assignment' };
    }
  }
  const current = chatStatus(version === ctx.appVersion ? ctx : { ...ctx, appVersion: version },
    source?.worker ?? step.chat, Math.max(step.linkedAt ?? 0, receipt?.at ?? 0), depth, needs);
  // A reused chat can show a passing answer for a different assignment.
  // Keep live and failed states visible while the exact receipt is missing.
  if (current.status === 'done' && (needs.verified || needs.stage === 'installed' || source) && key && ctx.workerAssignments && !receipt?.evidence) {
    return { ...base, chat, status: 'pending', word: 'Unconfirmed', detail: 'No completed turn recorded for this assignment' };
  }
  return { ...base, ...current };
}

/** A plan with every step's status read from its chat, and what it adds up to. */
export function planView(plan: BoardPlan, ctx: PlanContext, depth = 0): PlanView {
  const steps = plan.steps.map((st) => stepStatus(st, ctx, depth, plan.owner, plan));
  const statuses = steps.map((s) => s.status);
  const status = rollup(statuses);
  // Settled: every step done or skipped. A step the agent settled itself counts from the plan's last change.
  const settledAt = status === 'done' || status === 'skipped' ? Math.max(plan.updatedAt, ...steps.map((s) => s.settledAt ?? 0)) : undefined;
  return {
    owner: plan.owner, createdAt: plan.createdAt, title: plan.title, steps,
    done: statuses.filter((s) => s === 'done' || s === 'skipped').length, total: steps.length,
    status, updatedAt: plan.updatedAt, ...(settledAt !== undefined ? { settledAt } : {}),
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

// ── A finished plan quiets down ───────────────────────────────────────────────────────────────
// Every step done or skipped: the plan shows Done for a moment, then folds to one line
// ("✓ <title> · done"), and leaves the orchestrator's card once the owner has seen it in the
// chat, or after PLAN_HIDE_MS. The chat keeps the folded line. A plan with a failed, blocked or
// open step never folds by itself.

/** How long a finished plan shows whole, with its Done state, before it folds. */
export const PLAN_FOLD_MS = 60_000;
/** How long a folded finished plan stays on the card when the owner has not opened the chat. */
export const PLAN_HIDE_MS = 60 * 60_000;

export type PlanPhase = 'open' | 'folded' | 'gone';

/** Where a plan stands on the card (`seen`: the owner opened its chat after it settled), and when
    that next changes (null: never by itself). The chat draws 'gone' as folded. */
export function planPhase(view: Pick<PlanView, 'settledAt'>, now: number, seenAt?: number): { phase: PlanPhase; next: number | null } {
  const at = view.settledAt;
  if (at === undefined) return { phase: 'open', next: null };
  const seen = seenAt !== undefined && seenAt >= at;
  if (now < at + PLAN_FOLD_MS) return { phase: 'open', next: at + PLAN_FOLD_MS };
  if (!seen && now < at + PLAN_HIDE_MS) return { phase: 'folded', next: at + PLAN_HIDE_MS };
  return { phase: 'gone', next: null };
}
