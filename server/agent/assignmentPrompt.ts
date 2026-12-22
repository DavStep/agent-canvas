import type { ChatItem } from '../../shared/chat.ts';
import { splitFiles } from '../../shared/attachments.ts';
import { submissionKey } from '../../shared/operations.ts';

type Prompt = Extract<ChatItem, { kind: 'user' }>;

// send_to_session into a busy Codex worker uses Canvas's local client ID and
// untitled agent brief. The caller must also establish the same provider turn.
export function coordinationNote(client: string, text: string) {
  if (!client.startsWith('local-') || text.includes('<!-- canvas-result ')) return false;
  return splitFiles(text).text.startsWith('<!-- agent-canvas:brief {"from":"agent"} -->\n');
}

// A bare agent brief is also used to start independent work. Walk back only
// through contiguous notes to a marked submission on this exact turn.
export function assignmentPrompt(items: readonly ChatItem[], before = Infinity, skip?: (text: string) => boolean) {
  let latest: Prompt | undefined;
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!;
    if (item.kind !== 'user' || item.queued || item.questionAnswers || item.at > before || skip?.(item.text)) continue;
    latest ??= item;
    if (!latest.providerTurnId || item.providerTurnId !== latest.providerTurnId) break;
    if (!coordinationNote(item.id, item.text)) return item === latest || submissionKey(item.text) ? item : latest;
  }
  return latest;
}
