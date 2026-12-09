import type { NeedKind, SessionView } from '../../shared/types.ts';
import { answeredQuestion, attentionOf, delegated, lookSummary, replyReason, type ReplyReason } from '../../shared/attention.ts';

// Whether a waiting session really needs the owner, has something to look at, or is only done: shared/attention.ts.
export { attentionOf, isQuestion, lookCount, lookSummary, needsCount, needsOwner, type Attention } from '../../shared/attention.ts';

/** The word after "Needs you ·" on cards and in the rail. */
export function needLabel(need: NeedKind | null): string {
  return need === 'terminal' ? 'in terminal' : need === 'reply' ? 'done' : need ?? 'reply';
}

/** A session that finished its turn and has not been opened since: news, not a request. It
    clears itself when its chat is opened. */
export const isDone = (s: Pick<SessionView, 'state' | 'need'>): boolean => s.state === 'needs_you' && s.need === 'reply';

/** A finished session whose last turn answered a question and changed nothing: "Answered", not "Done". */
export const isAnswered = (s: Pick<SessionView, 'state' | 'need' | 'lastPrompt' | 'recentSteps'>): boolean => answeredQuestion(s);

/** What a finished turn's state line says, by why it says more than Done. */
export const replyLabels: Record<ReplyReason, string> = {
  asks: 'Asks you', plan: 'Plan ready', blocked: 'Blocked', answered: 'Answered', shows: 'To look at', unchecked: 'Unchecked',
};

/** What a finished session's state line says: "Asks you", "Plan ready", "Blocked", "Answered",
    "To look at" or "Unchecked" (shared/attention.ts), else "Done": changed and checked. */
export const doneLabel = (s: Pick<SessionView, 'state' | 'need' | 'lastPrompt' | 'lastAnswer' | 'recentSteps' | 'answerEnd' | 'look' | 'handoffs' | 'outcome'>): string => {
  const why = replyReason(s);
  if (why === null) return delegated(s) ? 'Delegated' : 'Done';
  return replyLabels[why];
};

/** A session stopped until the owner acts: an approval, a question or a terminal prompt. */

export const isBlocked = (s: Pick<SessionView, 'state' | 'need'>): boolean => s.state === 'needs_you' && s.need !== 'reply';

/** A session's title as shown everywhere: its name, or "Untitled session". */
export function titleOf(session: Pick<SessionView, 'name'>): string {
  const name = session.name.trim();
  return name === '' ? 'Untitled session' : name;
}

/** A project orchestrator's chat is named for its project: "agent-canvas orchestrator". */
export function orchestratorTitle(project: string): string {
  return `${project} orchestrator`;
}

export const requestLabels: Record<NeedKind, string> = {
  permission: 'Approval requested', question: 'Question', reply: 'Done', terminal: 'Terminal prompt', interrupted: 'Interrupted',
};

export function requestDetail(session: SessionView): string {
  // Something to look at: what it is and where, not the answer's first words.
  if (attentionOf(session) === 'look') return lookSummary(session.look);
  if (session.need === 'reply' && session.lastAnswer?.trim()) return session.lastAnswer.trim();
  return session.activity?.trim() ?? '';
}

export function requestedCommand(session: SessionView): string | null {
  const prefix = 'Wants to run: ';
  return session.need === 'permission' && session.activity?.startsWith(prefix)
    ? session.activity.slice(prefix.length).trim() || null : null;
}

/** Markdown flattened to the words it shows: link and image text, code without backticks, no
    emphasis, heading, quote or list marks, all on one line. Cards and the queue show plain text. */
export function plainText(text: string): string {
  return text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/```[a-z]*\n?/gi, '')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[\s(])[*_]([^*_\s][^*_]*?)[*_](?=[\s).,:;!?]|$)/g, '$1$2')
    .replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A tool step's label with an MCP tool's server prefix dropped: "mcp__ccd_turn__update_plan" reads "update plan". */
export function stepLabel(label: string): string {
  return label.replace(/^mcp__.+?__(\S+)/, (_, tool: string) => tool.replace(/_/g, ' '));
}
