// What the composer offers as the owner's next message, in the owner's own words. Two kinds of
// suggestion never mix: an answer's "Suggestion:" paragraph is the agent proposing what else could
// be done, and stays in the thread (AnswerReplies); the composer offers what the owner might type
// back. First the provider's own guess (ChatState.nextPrompt: Claude Code's prompt suggestion,
// Codex's thread prediction), then a reply in the owner's voice derived from the answer.
import { useMemo, useSyncExternalStore } from 'react';
import { useSettings } from '../settings.ts';
import { useAgui } from '../agui/useAgui.tsx';
import { isWidgetTool, widgetIdOf } from '../widgets/Widget.tsx';
import type { ChatItem } from '../../../shared/chat.ts';
import { finalAnswer } from '../../../shared/finalAnswer.ts';
import { answerBody, answerParts } from '../../../shared/outcome.ts';

/** The owner taking up what the answer's Suggestion paragraph proposes, without repeating it. */
export const TAKE_SUGGESTION = 'Go ahead with your suggestion';

/** The latest finished answer's text, or null while there is none (still streaming, say). */
function latestAnswer(items: ChatItem[]): string | null {
  const response = items.slice(items.findLastIndex(item => item.kind === 'user') + 1);
  const answers = finalAnswer(response);
  if (!answers.length || answers.some(item => item.streaming)) return null;
  return answers.map(item => answerBody(item.text)).join('\n\n');
}

const same = (a: string, b: string): boolean => a.replace(/\s+/g, ' ').trim().toLowerCase() === b.replace(/\s+/g, ' ').trim().toLowerCase();

/** The provider's guess, unless it only repeats a Suggestion paragraph the thread already shows. */
export function predictedReply(items: ChatItem[], nextPrompt: string | null | undefined): string | null {
  const text = nextPrompt?.trim();
  if (!text) return null;
  const answer = latestAnswer(items);
  const shown = answer === null ? [] : answerParts(answer).filter(part => part.kind === 'suggestion').map(part => part.text);
  return shown.some(s => same(s, text)) ? null : text;
}

export function composerSuggestion(items: ChatItem[], running: boolean, interrupted: boolean): string {
  if (interrupted) return 'Continue';
  if (running) return 'Give me a progress update';
  const text = latestAnswer(items);
  if (text === null) return 'What should we work on next?';
  const parts = answerParts(text);
  const question = parts.find(part => part.kind === 'question');
  if (question || text.trimEnd().endsWith('?')) return question?.options[0] ?? 'What would you recommend?';
  // The proposal itself is in the thread; here is only the owner's go-ahead.
  if (parts.some(part => part.kind === 'suggestion')) return TAKE_SUGGESTION;
  return 'Summarize the next steps';
}

const noSubscription = () => () => {};
export function useComposerSuggestion(items: ChatItem[], running: boolean, interrupted: boolean, pendingApproval: boolean,
  nextPrompt?: string | null) {
  const agui = useAgui();
  const previews = useSettings()?.composerSuggestions !== false;
  const ids = useMemo(() => {
    const ids: string[] = [];
    if (running || interrupted || pendingApproval) return ids;
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i]!;
      if (item.kind === 'user') break;
      if (item.kind === 'tool' && item.status === 'done' && isWidgetTool(item)) {
        const id = widgetIdOf(item.output);
        if (id) ids.push(id);
      }
    }
    return ids;
  }, [items, running, interrupted, pendingApproval]);
  // Today's widget schema expresses a follow-up as an "ask" action. Only watch the latest turn.
  const widgets = useSyncExternalStore(ids.length && agui ? agui.client.subscribe : noSubscription,
    () => ids.length ? agui?.client.state().widgets : undefined, () => undefined);
  return useMemo(() => {
    const previewedWidgets = new Set<string>();
    const choices = new Set<string>();
    if (previews && widgets) for (const id of ids) {
      for (const block of widgets[id]?.blocks ?? []) {
        if (block.type !== 'actions') continue;
        for (const { action, confirm } of block.items) if (action.kind === 'ask' && !confirm) {
          previewedWidgets.add(id);
          choices.add(action.text);
        }
      }
    }
    if (pendingApproval) return { suggestion: null, previewedWidgets };
    const predicted = running || interrupted ? null : predictedReply(items, nextPrompt);
    if (choices.size) return { suggestion: predicted ? [predicted, ...[...choices].filter(c => c !== predicted)] : [...choices], previewedWidgets };
    return { suggestion: predicted ?? composerSuggestion(items, running, interrupted), previewedWidgets };
  }, [pendingApproval, widgets, ids, previews, items, running, interrupted, nextPrompt]);
}
