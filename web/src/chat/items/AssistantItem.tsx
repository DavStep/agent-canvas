import { memo } from 'react';
import type { ChatItem } from '../../../../shared/chat.ts';
import { answerBody, answerParts, sameOutcome, type Outcome } from '../../../../shared/outcome.ts';
import { AnswerTables, Markdown } from '../Markdown.tsx';
import { OutcomeBadge } from '../../outcome/OutcomeBadge.tsx';
import { AnswerReplies } from '../../widgets/blocks/AnswerReplies.tsx';

type Props = { item: Extract<ChatItem, { kind: 'assistant' }>; outcome?: Outcome; onReply?(text: string): Promise<void> };

/** Drawn again only when its props change: unchanged items keep their identity (applyUpdate),
    so a streaming chat redraws only the item that grows. */
export const AssistantItem = memo(function AssistantItem({ item, outcome, onReply }: Props) {
  const body = answerBody(item.text);
  const parts = onReply && !item.streaming ? answerParts(body) : [];
  return (
    <div className={`t-reply${item.streaming ? ' is-streaming' : ''}`} aria-busy={item.streaming || undefined}>
      {outcome && <OutcomeBadge outcome={outcome} />}
      <AnswerTables.Provider value={!item.streaming}>
        {onReply && parts.some(part => part.kind !== 'markdown')
          ? <AnswerReplies parts={parts} onReply={onReply} /> : <Markdown text={body} />}
      </AnswerTables.Provider>
    </div>
  );
}, (a: Props, b: Props) => a.item === b.item && a.onReply === b.onReply && sameOutcome(a.outcome, b.outcome));
