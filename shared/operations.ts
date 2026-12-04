import { promptLine, splitFiles } from './attachments.ts';
import { briefDigest, readBrief } from './brief.ts';
import type { MainAction } from './mainActions.ts';
import type { StepStatus } from './plans.ts';

/** Captured when a project tool starts, before a later user message can steer the chat. */
export interface OperationRef { id: string; title: string; chat: string; boardAction?: string; via?: string; retryOf?: string }
export interface RequestActivity extends OperationRef {
  at: number;
  mainAction?: MainAction;
  state: StepStatus;
  word: string;
  activity?: string;
}

export function isOperation(value: unknown): value is OperationRef {
  if (!value || typeof value !== 'object') return false;
  return 'id' in value && typeof value.id === 'string' && !!value.id && value.id.length <= 1024
    && 'chat' in value && typeof value.chat === 'string' && !!value.chat
    && (!('boardAction' in value) || typeof value.boardAction === 'string' && value.boardAction.length <= 100)
    && 'title' in value && typeof value.title === 'string' && value.title.length <= 160;
}

export function operationTitle(text: string) {
  const { mark, body } = readBrief(splitFiles(text).text.replace(/^Worker for this task:[^\n]*\n+/i, ''));
  const { ask, summary } = briefDigest(body.slice(0, 2048), mark);
  const first = (ask || summary || promptLine(text)).replace(/^Worker for this task:[^\n]*\n+/i, '').trim().split('\n')[0];
  return first?.trim().slice(0, 160) || 'Image request';
}

const marker = (key: string) => `<!-- canvas-result ${key} -->`;
export function submissionKey(text: string) {
  if (!text.includes('<!-- canvas-result ')) return undefined;
  return /^(?:<!-- agent-canvas:brief [^\n]*? -->\n)?<!-- canvas-result ([a-zA-Z0-9-]+) -->(?:\n|$)/.exec(splitFiles(text).text)?.[1];
}

/** Preserve the brief header used by the provider's compact prompt renderer. */
export function markSubmission(text: string, key: string) {
  const marked = text.replace(/(<!-- agent-canvas:brief [^\n]*? -->\n)/, '$1' + marker(key) + '\n');
  return marked === text ? marker(key) + '\n' + text : marked;
}
