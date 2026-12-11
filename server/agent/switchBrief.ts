// The handoff an orchestrator's conversation carries to another subscription when its transcript
// cannot move there (another provider, the same login folder, a copy that went on by itself): the
// recent exchange with the owner, verbatim where it fits, and what the plan still holds.
import { markBrief, readBrief } from '../../shared/brief.ts';
import { splitFiles } from '../../shared/attachments.ts';
import type { ChatState } from '../../shared/chat.ts';

const PER_MESSAGE = 3_000;
const TOTAL = 24_000;
const NOT_ANSWERS = /^(?:API Error:|You've hit your .*limit|Claude AI usage limit reached)/i;

function excerpt(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const half = Math.floor(limit / 2);
  return `${text.slice(0, half)}\n[… cut …]\n${text.slice(-half)}`;
}

export interface SwitchBriefInput {
  state: Pick<ChatState, 'items' | 'plan' | 'hasOlder'>;
  fromName: string;
  toName: string;
  /** The previous turn was cut off (a usage limit): the new one continues it at once. */
  resume: boolean;
}

/** The brief, marked so the chat shows it compact (shared/brief.ts). */
export function switchBrief({ state, fromName, toName, resume }: SwitchBriefInput): string {
  const turns = state.items.flatMap(i => {
    if (i.kind === 'user' && !i.queued) {
      const { mark, body } = readBrief(i.text);
      const text = splitFiles(body).text.trim();
      return text ? [`${mark?.from === 'agent' ? 'Canvas agent (brief)' : 'Owner'}: ${excerpt(text, PER_MESSAGE)}`] : [];
    }
    if (i.kind === 'assistant' && !i.commentary && i.text.trim() && !NOT_ANSWERS.test(i.text.trim())) return [`You: ${excerpt(i.text.trim(), PER_MESSAGE)}`];
    return [];
  });
  const kept: string[] = [];
  let size = 0;
  for (const t of [...turns].reverse()) {
    if (size + t.length > TOTAL && kept.length) break;
    kept.unshift(t);
    size += t.length;
  }
  const dropped = turns.length - kept.length;
  const plan = (state.plan ?? []).filter(p => p.status !== 'completed').slice(0, 10).map(p => `- ${p.step}`);
  const body = [
    `Summary: The owner moved this conversation from ${fromName} to ${toName}. You are the same orchestrator; go on from where it stands.`,
    (dropped > 0 || state.hasOlder) && 'Earlier messages were left out; ask the owner or read the board with your tools if you need them.',
    kept.length ? `Conversation so far, oldest first\n\n${kept.join('\n\n')}` : 'There were no messages yet.',
    plan.length && `Steps still open in your plan\n${plan.join('\n')}`,
    'Worker chats, plans, schedules and the board are unchanged: read them with your tools rather than trusting this summary for their state.',
    resume
      ? 'Your previous turn was cut off by a usage limit on the other subscription. Continue where it left off.'
      : 'Reply with one short line saying you have the context. Do not call tools or start any work until the owner\'s next message.',
  ].filter(Boolean).join('\n\n');
  return markBrief(body, { from: 'switch', title: `Carried over from ${fromName}` });
}
