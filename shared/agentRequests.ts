import { promptLine } from './attachments.ts';
import type { ChatItem } from './chat.ts';

export interface AgentRequest {
  id: string;
  thread: string;
  label: string;
  at: number;
  messageId?: string;
  status: 'working' | 'queued' | 'waiting' | 'interrupted' | 'stopped' | 'done';
}

export function requestLabel(text: string): string {
  return promptLine(text).trim().split('\n', 1)[0]?.slice(0, 160) || 'Image request';
}

/** Reopened provider histories can use a different ID for the locally submitted message. */
export function requestMessage(task: AgentRequest, items: readonly ChatItem[]): string | undefined {
  let nearest: Extract<ChatItem, { kind: 'user' }> | undefined;
  for (const item of items) {
    if (item.kind !== 'user') continue;
    if (item.id === task.messageId) return item.id;
    if (requestLabel(item.text) === task.label && (!nearest || Math.abs(item.at - task.at) < Math.abs(nearest.at - task.at))) nearest = item;
  }
  return nearest?.id;
}
