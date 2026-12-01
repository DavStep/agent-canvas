import { readBrief } from './brief.ts';
import type { SessionView } from './types.ts';

export const CHAT_KINDS = ['task', 'infra'] as const;
export type ChatKind = typeof CHAT_KINDS[number];

export function isChatKind(value: unknown): value is ChatKind {
  return value === 'infra' || value === 'task';
}

// Match bounded operations. A feature such as “Build a release picker” is ordinary task work.
const operation = /^(?:(?:run|rerun) (?:the |all )?(?:tests?|checks?|typecheck|build|test suite)\b|(?:verify|validate) (?:the |an? )?(?:integrated |installed |packaged |release )?(?:build|install(?:ation)?|release|tests?)\b|(?:merge|push)(?:[- ]only|[- ]all| to (?:origin\/)?main| main| (?:the )?(?:branches|commits))|(?:build|package|ship|release|install|deploy)(?:[- ]only| (?:the |this |next )?(?:app|build|release|version|update)\b| v?\d+\.\d+)|(?:build|verify|validate|merge|push|release|install|ship|deploy|typecheck|test)\s*$)/i;
const infraStep = /^(?:build|test|typecheck|verify|validate|merge|push|ship|release|install|deploy)$/i;

export function workflowChatKind(stepId: string): ChatKind | undefined {
  return infraStep.test(stepId) ? 'infra' : undefined;
}

export function boardChatKind(s: Pick<SessionView, 'name' | 'lastPrompt' | 'chatKind'>, override?: ChatKind): ChatKind {
  if (override || s.chatKind) return override ?? s.chatKind!;
  const { body, mark } = readBrief(s.lastPrompt ?? '');
  const label = mark?.title || s.name.trim();
  // A named feature keeps its card when a follow-up asks it to run tests.
  const subject = label || body.trim().split('\n', 1)[0]!.replace(/^Summary:\s*/i, '');
  return operation.test(subject) ? 'infra' : 'task';
}
