// The session's reply, as safe Markdown; a caret while it streams. The first item of a finished
// turn's final answer opens with its outcome badge (shared/outcome.ts) in place of the answer's
// "Outcome:" line. Questions and suggestions stay in the text for now: once the widget kit lands
// (feat/widget-kit), answerAsks(item.text) feeds its `choice` and `followups` here.
import { memo } from 'react';
import type { ChatItem } from '../../../../shared/chat.ts';
import { answerBody, sameOutcome, type Outcome } from '../../../../shared/outcome.ts';
import { Markdown } from '../Markdown.tsx';
import { OutcomeBadge } from '../../outcome/OutcomeBadge.tsx';

type Props = { item: Extract<ChatItem, { kind: 'assistant' }>; outcome?: Outcome };

/** Drawn again only when its props change: unchanged items keep their identity (applyUpdate),
    so a streaming chat redraws only the item that grows. */
export const AssistantItem = memo(function AssistantItem({ item, outcome }: Props) {
  return (
    <div className={`t-reply${item.streaming ? ' is-streaming' : ''}`} aria-busy={item.streaming || undefined}>
      {outcome && <OutcomeBadge outcome={outcome} />}
      <Markdown text={answerBody(item.text)} />
    </div>
  );
}, (a: Props, b: Props) => a.item === b.item && sameOutcome(a.outcome, b.outcome));
