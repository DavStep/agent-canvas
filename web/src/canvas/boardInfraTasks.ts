import type { PlanView, StepView } from '../../../shared/plans.ts';
import type { SessionView } from '../../../shared/types.ts';
import type { WorkflowStepView } from '../../../shared/workflows.ts';
import { boardChatKind } from '../../../shared/chatKind.ts';
import { canFoldInfra, infraTaskResult, type InfraTaskResult } from '../../../shared/infraTask.ts';
import type { CardWait } from '../links/links.ts';
import type { Conversations } from './conversations.ts';

export interface BoardInfraTask { folded: boolean; result?: InfraTaskResult }

export function boardInfraTasks(sessions: SessionView[], plans: ReadonlyMap<string, PlanView>, waits: ReadonlyMap<string, CardWait>,
  workflow: ReadonlyMap<string, { step: WorkflowStepView }>, hideFinished: boolean, conversations?: Conversations, appVersion?: string) {
  const linked = new Map<string, StepView>();
  for (const plan of plans.values()) for (const step of plan.steps) {
    if (step.chat && !step.superseded && step.status !== 'skipped' && (!linked.has(step.chat) || step.status !== 'done')) linked.set(step.chat, step);
  }
  const tasks = new Map<string, BoardInfraTask>();
  for (const s of sessions) {
    const wait = waits.get(s.id), step = workflow.get(s.id)?.step;
    if (boardChatKind(s, conversations?.kinds?.[s.id], wait?.chatKind) !== 'infra') continue;
    const result = infraTaskResult(s, linked.get(s.id), step?.title, appVersion);
    const folded = hideFinished && !wait && (!step || (step.state === 'done' && !step.actions.length))
      && canFoldInfra(s, result, conversations?.messages[s.id]);
    tasks.set(s.id, { folded, result });
  }
  return tasks;
}
