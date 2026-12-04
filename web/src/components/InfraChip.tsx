import { attentionOf } from '../../../shared/attention.ts';
import { boardChatKind, type ChatKind } from '../../../shared/chatKind.ts';
import { infraTaskResult, type InfraTaskResult } from '../../../shared/infraTask.ts';
import { outcomeText } from '../../../shared/outcome.ts';
import { STEP_STATE_LABEL, type WorkflowStepView } from '../../../shared/workflows.ts';
import type { SessionView } from '../../../shared/types.ts';
import { doneLabel, isDone, titleOf } from '../briefing.ts';
import type { CardWait } from '../links/links.ts';
import { matrixStateOf } from '../micro/status.ts';
import { MatrixGlyph, type MatrixState } from '../micro/MatrixGlyph.tsx';
import { CardIcon } from './CardIcon.tsx';

export function showsInfraChip(s: SessionView, override?: ChatKind, wait?: CardWait | null, step?: WorkflowStepView): boolean {
  if (boardChatKind(s, override, wait?.chatKind) !== 'infra' || step?.actions.length) return false;
  const attention = attentionOf(s);
  return attention !== 'needs' && attention !== 'look' && !s.interruption && !wait?.blocked && !(s.state !== 'working' && s.outcome?.kind === 'blocked');
}

export function infraStatus(s: SessionView, wait?: CardWait | null, result = infraTaskResult(s)): string {
  if (s.state === 'working') return 'Working';
  if (wait?.pendingSources) return wait.afterAny && wait.pendingSources > 1 ? `Waiting on any of ${wait.pendingSources}` : `Waiting on ${wait.pendingSources}`;
  if (wait) return wait.kind === 'message' ? 'Message queued' : wait.reason;
  if (s.state === 'unknown') return 'Unknown';
  if (result) return result.word;
  if (s.outcome) return outcomeText(s.outcome);
  return isDone(s) ? doneLabel(s) : 'Idle';
}

export function InfraChip({ session: s, wait, step, result = infraTaskResult(s) }: { result?: InfraTaskResult; session: SessionView; wait?: CardWait | null; step?: WorkflowStepView }) {
  const status = step && !wait && step.state !== 'done' ? STEP_STATE_LABEL[step.state] : infraStatus(s, wait, result);
  const title = titleOf(s);
  // Keep the outstanding action legible in a compact chip. The tooltip carries the version.
  const pending = result?.status === 'pending' && status.split(' · ')[1];
  const label = pending ? pending.charAt(0).toUpperCase() + pending.slice(1) : status;
  const failure = step?.state === 'failed' || result?.status === 'failed';
  // The subtitle keeps the last result. The plate follows the session unless a task still needs action.
  let plate = matrixStateOf(s);
  if (failure) plate = 'interrupted';
  else if (result?.status === 'needs_you') plate = 'needs';
  else if (result?.status === 'pending' || (s.state !== 'working' && wait)) plate = 'idle';
  return <InfraChipFace heading title={title} label={label + (s.state === 'working' && wait ? ' · queued' : '')} plate={plate}
    tip={[title, wait?.reason || status, s.state === 'working' && s.activity].filter(Boolean).join('\n')} />;
}

export function InfraChipFace({ title, label, plate, tip, heading }: { heading?: boolean; title: string; label: string; plate: MatrixState; tip?: string }) {
  const glyph = /^(?:merge|push)/i.test(title) ? 'branch' : /^(?:verify|validate|test|run.*(?:tests|checks))/i.test(title) ? 'approval' : 'command';
  return (
    <span className="infra-line" title={tip}>
      <span className="infra-glyph"><CardIcon name={glyph} /></span>
      <span className="infra-copy"><span className="infra-title" role={heading ? 'heading' : undefined} aria-level={heading ? 3 : undefined}>{title}</span><span className="infra-status">{label}</span></span>
      <span className="infra-state" aria-hidden="true"><MatrixGlyph state={plate} /></span>
    </span>
  );
}
