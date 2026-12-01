import { attentionOf } from '../../../shared/attention.ts';
import { boardChatKind, infraResult, type ChatKind } from '../../../shared/chatKind.ts';
import { outcomeText } from '../../../shared/outcome.ts';
import { STEP_STATE_LABEL } from '../../../shared/workflows.ts';
import type { SessionView } from '../../../shared/types.ts';
import { doneLabel, isDone, titleOf } from '../briefing.ts';
import type { CardWait } from '../links/links.ts';
import { useWorkflowStep } from '../workflows/store.ts';
import { WorkflowStepRow } from '../workflows/StepRow.tsx';
import { MatrixGlyph, type MatrixState } from '../micro/MatrixGlyph.tsx';
import { CardIcon } from './CardIcon.tsx';

export function showsInfraChip(s: SessionView, override?: ChatKind, wait?: CardWait | null): boolean {
  if (boardChatKind(s, override, wait?.chatKind) !== 'infra') return false;
  const attention = attentionOf(s);
  return attention !== 'needs' && attention !== 'look' && !s.interruption && !wait?.blocked && !(s.state !== 'working' && s.outcome?.kind === 'blocked');
}

export function infraStatus(s: SessionView, wait?: CardWait | null): string {
  if (s.state === 'working') return 'Working';
  if (wait?.pendingSources) return wait.afterAny && wait.pendingSources > 1 ? `Waiting on any of ${wait.pendingSources}` : `Waiting on ${wait.pendingSources}`;
  if (wait) return wait.kind === 'message' ? 'Message queued' : wait.reason;
  if (s.state === 'unknown') return 'Unknown';
  const result = infraResult(s);
  if (result) return result.word;
  if (s.outcome) return outcomeText(s.outcome);
  return isDone(s) ? doneLabel(s) : 'Idle';
}

export function InfraChip({ session: s, wait, pinned }: { session: SessionView; wait?: CardWait | null; pinned?: boolean }) {
  const workflow = useWorkflowStep(s.id);
  const status = workflow && !wait && workflow.step.state !== 'done' ? STEP_STATE_LABEL[workflow.step.state] : infraStatus(s, wait);
  const title = titleOf(s);
  const result = infraResult(s);
  const failure = workflow?.step.state === 'failed' || result?.status === 'failed';
  let plate: MatrixState = 'idle';
  if (failure) plate = 'interrupted';
  else if (s.state === 'working') plate = 'working';
  else if (!wait && (s.outcome || isDone(s) || result)) plate = 'done';
  const glyph = /^(?:merge|push)/i.test(title) ? 'branch' : /^(?:verify|validate|test|run.*(?:tests|checks))/i.test(title) ? 'approval' : 'command';
  return <>
    <div className="infra-line" title={[title, wait?.reason || status, s.state === 'working' && s.activity].filter(Boolean).join('\n')}>
      <span className="infra-glyph"><CardIcon name={glyph} /></span>
      <div className="infra-copy"><h3>{title}</h3><span className="infra-status">{status}{s.state === 'working' && wait && ' · queued'}</span></div>
      {pinned && <span aria-label="Pinned" title="Pinned">☆</span>}
      <span className="infra-state" aria-hidden="true"><MatrixGlyph state={plate} /></span>
    </div>
    {workflow && workflow.step.actions.length > 0 && <WorkflowStepRow cardId={s.id} />}
  </>;
}
