import { whereLabel, outcomeText } from './outcome.ts';
import { stepResult } from './workflows.ts';
import { readBrief } from './brief.ts';
import type { SessionView } from './types.ts';

export const CHAT_KINDS = ['task', 'infra'] as const;
export type ChatKind = typeof CHAT_KINDS[number];

export function isChatKind(value: unknown): value is ChatKind {
  return value === 'infra' || value === 'task';
}

// Match bounded operations. A feature such as “Build a release picker” is ordinary task work.
const operations = [
  /^(?:update(?: (?:the )?app)?|(?:npm run )?update-app)$/i,
  /^(?:run|rerun) (?:the |all )?(?:(?:release|unit|integration|smoke) )?(?:tests?|checks?|typecheck|build|test suite)\b/i,
  /^(?:verify|validate) (?:the |an? )?(?:integrated |installed |packaged |release )?(?:build|installation|install|release|tests?)$/i,
  /^(?:merge|push)(?:[- ]only|[- ]all(?: commits| branches)?| (?:in)?to (?:origin\/)?main| main| (?:the )?(?:branches|commits))$/i,
  /^(?:build|package|ship|release|install|deploy)(?:[- ]only| (?:the |this |next )?(?:app|build|release|version|update)| v?\d+\.\d+(?:\.\d+)?[\w.-]*)$/i,
  /^(?:nightly|scheduled|daily|weekly) (?:build|tests?|checks?|typecheck|release verification)$/i,
];
const infraStep = /^(?:build|test|typecheck|verify|validate|merge|push|ship|release|install|deploy)$/i;

export function workflowChatKind(stepId: string): ChatKind | undefined {
  return infraStep.test(stepId) ? 'infra' : undefined;
}

export function boardChatKind(s: Pick<SessionView, 'name' | 'lastPrompt' | 'chatKind'> & Partial<Pick<SessionView, 'state'>>, override?: ChatKind, queuedKind?: ChatKind): ChatKind {
  if (override) return override;
  if (queuedKind && s.state !== 'working') return queuedKind;
  if (s.chatKind) return s.chatKind;
  const { body, mark } = readBrief(s.lastPrompt ?? '');
  const label = mark?.title || s.name.trim();
  // A named feature keeps its card when a follow-up asks it to run tests.
  const subject = label || body.trim().split('\n', 1)[0]!.replace(/^Summary:\s*/i, '');
  const line = subject.trim().replace(/[.!]$/, '');
  return infraStep.test(line) || operations.some(pattern => pattern.test(line)) ? 'infra' : 'task';
}

/** A completed operation's reported result. Command names in a prompt are never evidence. */
export function infraResult(s: Pick<SessionView, 'state' | 'need' | 'lastAnswer' | 'answerEnd' | 'outcome'>) {
  if (!(s.state === 'idle' || (s.state === 'needs_you' && s.need === 'reply'))) return undefined;
  const answer = s.answerEnd ?? s.lastAnswer ?? '';
  const step = stepResult(answer);
  if (s.outcome?.kind === 'blocked') return { status: 'blocked', word: 'Blocked', detail: outcomeText(s.outcome) } as const;
  if (step && !step.ok) return { status: 'failed', word: 'Failed', detail: step.reason } as const;
  // A short, standalone check result, including a final explicit test-summary line.
  const line = answer.trim().split('\n').at(-1)?.trim() ?? '';
  const check = /^(?:all (?:\d+ )?)?(?:tests?|checks?|typecheck|build|verification) (passed|failed)[.!]?$/i.exec(line);
  if (check?.[1]?.toLowerCase() === 'failed') return { status: 'failed', word: line.replace(/[.!]$/, '') } as const;
  if (s.outcome?.where && (s.outcome.kind === 'verified' || s.outcome.kind === 'unverified')) {
    return { status: 'done', word: whereLabel(s.outcome.where), detail: outcomeText(s.outcome), checkPassed: !!check || !!step?.ok } as const;
  }
  if (check) return { status: 'done', word: line.replace(/[.!]$/, ''), checkPassed: true } as const;
  if (step?.ok) return { status: 'done', word: 'Done', checkPassed: true } as const;
  return undefined;
}
