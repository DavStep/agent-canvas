// A chip uses the same job requirements as a linked plan step. Being idle alone is
// not evidence of success: require an outcome or a concrete successful check.
import { readBrief, briefDigest } from './brief.ts';
import { infraResult } from './chatKind.ts';
import { stepStatus, type StepView } from './plans.ts';
import type { SessionView } from './types.ts';

export type InfraTaskResult = Pick<StepView, 'status' | 'word' | 'installerTurnAt'>;

export function infraTaskResult(s: SessionView, linked?: InfraTaskResult, jobTitle?: string, appVersion?: string): InfraTaskResult | undefined {
  if (s.interruption || (s.state !== 'idle' && !(s.state === 'needs_you' && s.need === 'reply'))) return;
  if (s.state === 'idle' && !s.need && s.stopped) return { status: 'pending', word: 'Stopped' };
  const result = infraResult(s);
  if (result && result.status !== 'done') return result;
  if (linked && linked.status !== 'done' && linked.status !== 'skipped') return linked;
  if (linked?.status === 'done' && linked.installerTurnAt !== undefined && (s.lastPromptAt ?? 0) <= linked.installerTurnAt) return linked;
  if (s.ownerChecked && s.outcome?.kind === 'unverified') return { status: 'done', word: 'Checked by you' };
  if (!result && s.outcome?.kind !== 'verified') return;
  if (s.outcome?.kind === 'planned' || s.outcome?.kind === 'blocked') return;
  const brief = readBrief(s.lastPrompt ?? '');
  const { ask, summary } = briefDigest(brief.body, brief.mark);
  // Keep each label distinct and use the plan's rules for stage requests.
  const title = [jobTitle, s.name, ask, summary].filter(Boolean).join('. ');
  // A manual "Show as infrastructure" choice applies to this read as well.
  const worker = s.chatKind === 'infra' ? s : { ...s, chatKind: 'infra' as const };
  return stepStatus({ id: s.id, title, chat: s.id }, { sessions: [worker], ...(appVersion && { appVersion }) });
}

/** The reader keeps finished, unread replies in needs_you until marked seen.
 * A local send can arrive before the next provider snapshot. */
export function canFoldInfra(s: SessionView, result: InfraTaskResult | undefined, message = 0): boolean {
  return s.state === 'idle' && !s.interruption && !s.need && result?.status === 'done'
    && Math.max(message, s.lastPromptAt ?? 0) <= (s.completedAt ?? s.stateSince);
}
