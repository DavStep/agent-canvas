import type { ChatItem } from './chat.ts';

/** The answer the chat shows after the turn's last tool call. Codex can distinguish commentary. */
export function finalAnswer(response: readonly ChatItem[]): Extract<ChatItem, { kind: 'assistant' }>[] {
  const lastTool = response.findLastIndex(i => i.kind === 'tool');
  const prose = response.slice(lastTool + 1).filter((i): i is Extract<ChatItem, { kind: 'assistant' }> =>
    i.kind === 'assistant' && i.text.trim() !== '' && !/^API Error:/.test(i.text.trim()));
  const final = prose.filter(i => !i.commentary);
  return final.length ? final : prose;
}
