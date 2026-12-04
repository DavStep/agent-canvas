// A waiting card's state: "Waiting for Fix login" with a queue glyph, its queued prompt on hover.
import { FailedStartNotice } from './FailedStartNotice.tsx';
import { QueueIcon } from './CardMenu.tsx';
import type { CardWait } from './links.ts';

const short = (text: string, max = 600): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export function WaitChip({ wait, destination, onOpenChat }: { wait: CardWait; destination: string; onOpenChat(trigger: HTMLElement, keyboard: boolean): void }) {
  if (wait.failure) return <FailedStartNotice key={`${wait.runId}:${wait.failure.attempt}`} failure={wait.failure}
    id={wait.runId} prompt={wait.prompt} destination={destination} onOpenChat={onOpenChat} />;
  return (
    <span className={`chip link-wait is-${wait.status}${wait.kind === 'message' ? ' is-message' : ''}`}
      title={`${wait.reason}\n\n${wait.kind === 'message' ? (wait.count && wait.count > 1 ? `Next of ${wait.count} queued messages` : 'Queued message') : 'Queued prompt'}:\n${short(wait.prompt)}`}>
      <QueueIcon /><span>{wait.reason}</span>
    </span>
  );
}
