import { useMemo, useSyncExternalStore } from 'react';
import { threadReplies } from './replyParts.ts';
import { useSettings } from '../settings.ts';
import { useAgui } from '../agui/useAgui.tsx';
import { isWidgetTool, widgetIdOf } from '../widgets/Widget.tsx';
import type { ChatItem } from '../../../shared/chat.ts';
import { finalAnswer } from '../../../shared/finalAnswer.ts';
import { answerBody, answerParts } from '../../../shared/outcome.ts';

export function composerSuggestion(items: ChatItem[], running: boolean, interrupted: boolean): string {
  if (interrupted) return 'Continue';
  if (running) return 'Give me a progress update';
  const response = items.slice(items.findLastIndex(item => item.kind === 'user') + 1);
  const answers = finalAnswer(response);
  if (!answers.length || answers.some(item => item.streaming)) return 'What should we work on next?';
  const text = answers.map(item => answerBody(item.text)).join('\n\n');
  const parts = answerParts(text);
  const suggestion = parts.find(part => part.kind === 'suggestion')?.text;
  if (suggestion) return suggestion;
  const question = parts.find(part => part.kind === 'question');
  if (question || text.trimEnd().endsWith('?')) return question?.options[0] ?? 'What would you recommend?';
  return 'Summarize the next steps';
}

const noSubscription = () => () => {};
export function useComposerSuggestion(items: ChatItem[], running: boolean, interrupted: boolean, pendingApproval: boolean) {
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
    if (!interrupted) for (const text of threadReplies(items, !running).suggestions) choices.add(text);
    return { suggestion: choices.size ? [...choices] : composerSuggestion(items, running, interrupted), previewedWidgets };
  }, [pendingApproval, widgets, ids, previews, items, running, interrupted]);
}
