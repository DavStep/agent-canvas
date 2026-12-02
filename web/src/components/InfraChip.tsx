import { attentionOf } from '../../../shared/attention.ts';
import { boardChatKind, infraResult, type ChatKind } from '../../../shared/chatKind.ts';
import { outcomeText } from '../../../shared/outcome.ts';
import { STEP_STATE_LABEL, type WorkflowStepView } from '../../../shared/workflows.ts';
import type { SessionView } from '../../../shared/types.ts';
import { doneLabel, isDone, titleOf } from '../briefing.ts';
import type { CardWait } from '../links/links.ts';
import { matrixStateOf } from '../micro/status.ts';
import { MatrixGlyph } from '../micro/MatrixGlyph.tsx';
import { CardIcon } from './CardIcon.tsx';

export function showsInfraChip(s: SessionView, override?: ChatKind, wait?: CardWait | null, step?: WorkflowStepView): boolean {
  if (boardChatKind(s, override, wait?.chatKind) !== 'infra' || step?.actions.length) return false;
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

export function InfraChip({ session: s, wait, pinned, step }: { session: SessionView; wait?: CardWait | null; pinned?: boolean; step?: WorkflowStepView }) {
  const status = step && !wait && step.state !== 'done' ? STEP_STATE_LABEL[step.state] : infraStatus(s, wait);
  const title = titleOf(s);
  const result = infraResult(s);
  const failure = step?.state === 'failed' || result?.status === 'failed';
  let plate = matrixStateOf(s);
  if (failure) plate = 'interrupted';
  else if (s.state !== 'working' && wait) plate = 'idle';
  else if (plate === 'idle' && (s.outcome || result)) plate = 'done';
  const glyph = /^(?:merge|push)/i.test(title) ? 'branch' : /^(?:verify|validate|test|run.*(?:tests|checks))/i.test(title) ? 'approval' : 'command';
  return (
    <div className="infra-line" title={[title, wait?.reason || status, s.state === 'working' && s.activity].filter(Boolean).join('\n')}>
      <span className="infra-glyph"><CardIcon name={glyph} /></span>
      <div className="infra-copy"><h3>{title}</h3><span className="infra-status">{status}{s.state === 'working' && wait && ' · queued'}</span></div>
      {pinned && <span aria-label="Pinned" title="Pinned">☆</span>}
      <span className="infra-state" aria-hidden="true"><MatrixGlyph state={plate} /></span>
    </div>
  );
}
