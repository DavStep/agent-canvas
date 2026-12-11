// A brief one of the app's agents delegated to this chat (shared/brief.ts), shown compact: who sent
// it, the ask, and its summary in a few lines. "Show full brief" opens the whole brief in place, as
// rendered Markdown; that stays open for this message, also after the chat is opened again.
import { memo, useState, type ReactNode } from 'react';
import { briefDigest, type BriefMark } from '../../../../shared/brief.ts';
import { Markdown } from '../Markdown.tsx';
import { Chevron } from './ToolRow.tsx';

const SENDER: Record<BriefMark['from'], string> = { orchestrator: 'Project orchestrator', agent: 'Canvas agent', switch: 'Previous subscription' };

// Which briefs the owner opened, by message id, kept across relaunches (the newest few hundred).
const OPEN_KEY = 'agent-canvas.chat.openBrief';
const OPEN_MAX = 400;
let opened: string[] | null = null;

function openList(): string[] {
  if (opened) return opened;
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(OPEN_KEY) ?? '[]') as unknown;
    opened = Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string').slice(-OPEN_MAX) : [];
  } catch { opened = []; }
  return opened;
}

export const briefOpen = (id: string): boolean => openList().includes(id);

export function setBriefOpen(id: string, open: boolean): void {
  const list = openList().filter((x) => x !== id);
  if (open) list.push(id);
  opened = list.slice(-OPEN_MAX);
  try { globalThis.localStorage?.setItem(OPEN_KEY, JSON.stringify(opened)); } catch { /* private mode: this run only */ }
}

/** A hand-off arrow, as the Delegated divider draws it. */
const HandOff = () => (
  <svg className="i" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M5 2.5H2.5v7h7V7M6.5 2.5h3v3M9.5 2.5 5.5 6.5" /></svg>
);

export const BriefItem = memo(function BriefItem({ id, mark, body, attached }: { id: string; mark: BriefMark; body: string; attached?: ReactNode }) {
  const [open, setOpen] = useState(() => briefOpen(id));
  const { ask, summary, more } = briefDigest(body, mark);
  const toggle = () => { setBriefOpen(id, !open); setOpen(!open); };
  const bodyId = `brief-${id}`;
  return (
    <section className={`t-brief${open ? ' is-open' : ''}`} data-message-id={id} aria-label={`Brief from the ${SENDER[mark.from].toLowerCase()}`}>
      <div className="t-brief-from"><HandOff /><span>Brief from the {SENDER[mark.from].toLowerCase()}</span></div>
      {ask !== '' && <h3 className="t-brief-ask">{ask}</h3>}
      {attached}
      <div id={bodyId} className={open ? 't-brief-body' : 't-brief-summary'}>
        <Markdown text={open || summary === '' ? body : summary} />
      </div>
      {(more || open) && (
        <button type="button" className="t-brief-toggle" aria-expanded={open} aria-controls={bodyId} onClick={toggle}>
          <Chevron open={open} />{open ? 'Show less' : 'Show full brief'}
        </button>
      )}
    </section>
  );
});
