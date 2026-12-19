import { memo } from 'react';
import type { ChatItem } from '../../../../shared/chat.ts';
import type { Deliveries } from '../../../../shared/chatFiles.ts';
import { answerBody, sameOutcome, type Outcome } from '../../../../shared/outcome.ts';
import { ReplyItem } from '../ChatFile.tsx';
import { replyMarkdown } from '../Markdown.tsx';
import { OutcomeBadge } from '../../outcome/OutcomeBadge.tsx';
import { AnswerReplies } from '../../widgets/blocks/AnswerReplies.tsx';
import { partsOf } from '../replyParts.ts';

/** `asks`: the answer's Question and Suggestion paragraphs are labelled (a final answer, done);
    `answered` and `open` say which questions have an answer and which wait in the composer. */
type Props = { files?: Deliveries; item: Extract<ChatItem, { kind: 'assistant' }>; outcome?: Outcome; asks?: boolean; answered?: Map<number, string>; open?: Set<number> };

/** Drawn again only when its props change: unchanged items keep their identity (applyUpdate),
    so a streaming chat redraws only the item that grows. */
export const AssistantItem = memo(function AssistantItem({ item, files, outcome, asks, answered, open }: Props) {
  const body = answerBody(item.text);
  const parts = asks && !item.streaming ? partsOf(item) : [];
  return (
    <div className={`t-reply${item.streaming ? ' is-streaming' : ''}`} aria-busy={item.streaming || undefined}>
      {outcome && <OutcomeBadge outcome={outcome} />}
      <ReplyItem.Provider value={item.streaming ? null : item.id}>
        {parts.some(part => part.kind !== 'markdown')
          ? <AnswerReplies parts={parts} answered={answered} open={open} files={files} /> : replyMarkdown(body, files && new Map(files))}
      </ReplyItem.Provider>
    </div>
  );
}, (a: Props, b: Props) => a.item === b.item && sameMap(a.files, b.files) && a.asks === b.asks && sameMap(a.answered, b.answered) && sameSet(a.open, b.open) && sameOutcome(a.outcome, b.outcome));

function sameMap<K>(a?: ReadonlyMap<K, string>, b?: ReadonlyMap<K, string>): boolean {
  if (a === b) return true;
  if (!a || !b || a.size !== b.size) return false;
  for (const [k, v] of a) if (b.get(k) !== v) return false;
  return true;
}
function sameSet(a?: Set<number>, b?: Set<number>): boolean {
  if (a === b) return true;
  if (!a || !b || a.size !== b.size) return false;
  for (const k of a) if (!b.has(k)) return false;
  return true;
}
