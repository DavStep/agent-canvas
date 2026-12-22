import { asksOwner } from './attention.ts';
import { infraResult } from './chatKind.ts';
import type { ChatItem } from './chat.ts';
import { submissionKey } from './operations.ts';
import { answerBody, openQuestion, outcomeText } from './outcome.ts';
import type { BoardPlan, PlanContext, PlanStep, StepView } from './plans.ts';
import type { WorkerAssignment } from './types.ts';

export interface OwnerCheck { owner: string; step: string; result: string; anchor?: string; at: number }
export type ReviewRequest = Pick<OwnerCheck, 'owner' | 'step' | 'result'> & { undo: boolean };
export interface ReviewAction extends ReviewRequest {
  worker: string;
  anchor?: string;
  answer?: string;
  marker?: string;
  turn?: string;
}

// Keep answer text out of persisted acknowledgements. The fingerprint supplements
// the turn id and timestamps for providers that can revise an answer in place.
function fingerprint(text: string) {
  let a = 2166136261, b = 5381;
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 16777619);
    b = Math.imul(b, 33) ^ text.charCodeAt(i);
  }
  return [a, b];
}

// A loaded transcript can be ahead of the snapshot. Only associate a control
// with the latest completed answer, never with the next turn on this chat.
export function matchesReview(action: ReviewAction, items: readonly ChatItem[]) {
  const last = items.findLast(i => i.kind === 'assistant' || i.kind === 'user');
  if (last?.kind !== 'assistant' || last.streaming || last.commentary) return false;
  const prompt = items.findLast((i): i is Extract<ChatItem, { kind: 'user' }> => i.kind === 'user' && !i.questionAnswers);
  if (prompt?.queued || (action.turn && prompt?.providerTurnId && prompt.providerTurnId !== action.turn)) return false;
  const turn = last.providerTurnId ?? prompt?.providerTurnId;
  if (action.turn && turn && action.turn !== turn) return false;
  const key = prompt && submissionKey(prompt.text);
  if (action.marker && key && action.marker !== key) return false;
  if (action.turn && turn) return true;
  if (action.marker) return action.marker === key;
  return !!action.answer && answerBody(last.text).trim() === action.answer;
}

export function withOwnerCheck(plan: BoardPlan, step: PlanStep, view: StepView, ctx: PlanContext, receipt?: WorkerAssignment): StepView {
  if (view.status !== 'needs_you' || view.word !== 'Needs check' || !step.chat) return view;
  // A missing delivery stage still needs its own evidence.
  if (view.missingStage) return view;
  const linkedAt = step.linkedAt ?? plan.createdAt;
  const worker = step.source?.worker ?? view.chat ?? step.chat;
  const session = ctx.sessions.find(s => s.id === worker);
  const queued = step.source?.queued;
  if ((step.assignmentId || step.queue) && !queued && (!receipt?.evidence || receipt.outcome !== 'finished')) return view;
  const outcome = queued?.outcome ?? receipt?.evidence?.outcome ?? session?.outcome;
  if (outcome?.kind === 'blocked') return view;
  const at = queued?.completedAt ?? receipt?.evidence?.completedAt ?? session?.completedAt ?? session?.stateSince;
  if (at == null || (!queued && !receipt && (at < linkedAt || (!session?.lastAnswer && !outcome)))) return view;
  const turn = step.source?.turn ?? session?.providerTurnId;
  // Older plans sometimes linked the chat before dispatch and only marked a
  // sibling row. Use that operation's unique current delivery as an extra
  // identity guard. Never borrow its check or outcome for the unmarked row.
  const deliveries = !receipt && !queued && plan.operation ? ctx.workerAssignments?.filter(a =>
    a.origin === plan.owner && a.worker === worker && a.operation?.id === plan.operation?.id &&
    a.at >= linkedAt - 2000) : undefined;
  const current = deliveries?.filter(a => !a.superseded);
  if (deliveries?.length && current?.length !== 1) return view;
  const delivery = receipt ?? current?.[0];
  const marker = delivery?.attemptId ?? delivery?.id;
  if (delivery && (delivery.outcome !== 'finished' || delivery.working || delivery.evidence?.report?.status === 'failed' ||
    delivery.evidence?.outcome.kind === 'blocked')) return view;
  const identity = [plan.owner, plan.createdAt, plan.operation?.id, step.id, step.title, step.chat,
    step.linkedAt, step.assignmentId, step.queue?.id, step.source?.operation, worker, delivery?.id, marker, at, outcome?.kind, outcome?.where,
    step.source?.turn, receipt?.at];
  const anchor = receipt || queued ? JSON.stringify(identity) : undefined;
  const result = JSON.stringify([...identity, turn, session?.lastPromptAt,
    fingerprint((session?.lastAnswer ?? '') + '\n' + (session?.answerEnd ?? ''))]);
  const historical = !session || receipt?.superseded || (session.lastPromptAt ?? 0) > at ||
    (step.source && session.providerTurnId && turn !== session.providerTurnId);
  const saved = plan.ownerChecks?.find(c => c.owner === plan.owner && c.step === step.id &&
    (c.result === result || (historical && anchor && c.anchor === anchor)));
  const reviewed: StepView = saved ? { ...view, status: 'done', word: 'Checked by you', settledAt: saved.at,
    checkedAt: saved.at, detail: 'Owner review' + (outcome ? ' · ' + outcomeText(outcome) : '') } : view;
  // Historical checks stay with their receipt. Never offer the action for a
  // different result on the same worker, or during a retry or an open ask.
  if (historical || !session || session.interruption || session.stopped || session.askedInAnswer || session.outcome?.kind === 'blocked' ||
      !(session.state === 'idle' || session.state === 'needs_you' && session.need === 'reply') ||
      (session.need && session.need !== 'reply') || delivery?.superseded || /^(failed|error|interrupted|cancelled)$/i.test(session.rawStatus) ||
      (delivery && session.lastPromptAt !== undefined && (session.lastPromptAt < delivery.at - 2000 ||
        session.lastPromptAt > (delivery.evidence?.completedAt ?? at))) ||
      ctx.runs?.some(r => r.status !== 'started' && r.target.kind === 'session' && r.target.id === worker) ||
      ctx.workerAssignments?.some(a => a.worker === worker && !a.superseded && (a.working || a.outcome === 'pending' || a.outcome === 'permission' || a.at > at))) return reviewed;
  const answer = session.answerEnd ?? session.lastAnswer;
  if (asksOwner(answer) || openQuestion(answer) || infraResult(session)?.status === 'failed') return reviewed;
  return { ...reviewed, review: { owner: plan.owner, step: step.id, worker, result, anchor, undo: !!saved,
    marker, turn, answer: session.lastAnswer?.trim() } };
}
