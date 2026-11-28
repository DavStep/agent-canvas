// Whether a session needs the owner, or is only done. The reader marks every finished turn as
// waiting (need 'reply': "finished, not opened yet"); most of those are plain completions with
// nothing to check. A finished turn needs the owner only when its words say so: it ends on a
// question or a decision for them, it answered a question they asked, or it made something to
// look at (screenshots, images, video, a running preview). Blocked sessions (an approval, a
// question, a terminal prompt, an interruption) always need the owner.
// One rule for every place that says "Needs you": the Needs-you strip and its globe, the canvas
// agent's orb, the top bar's count, the window title and the Dock badge. Pure and cheap: no
// `node:` imports, plain string tests over what the snapshot already carries.
import type { SessionView } from './types.ts';

/** 'needs': the owner should act or look; 'done': finished, nothing to check; null: neither. */
export type Attention = 'needs' | 'done' | null;
/** Why a finished turn needs the owner: it asks them, it answered them, or it has something to show. */
export type ReplyReason = 'asks' | 'answered' | 'shows';

/** What the rule reads; a caller that knows only the state and need gets the blocked/done split. */
export type AttentionFacts = Pick<SessionView, 'state' | 'need'> &
  Partial<Pick<SessionView, 'lastPrompt' | 'lastAnswer' | 'recentSteps' | 'answerEnd' | 'visuals'>>;
type Facts = AttentionFacts;

/** Words that open a request for information rather than for work. */
const ASKS = /^(?:what|what's|whats|why|how|how's|where|where's|when|who|who's|whom|whose|which|explain|describe|tell me)\b/i;
/** "Can you…", "Could you…", "Please…": work asked for politely, even when it ends in "?". */
const POLITE_REQUEST = /^(?:(?:can|could|would|will|won't|wouldn't)\s+(?:you|u)\b(?!\s+(?:please\s+)?(?:explain|tell|describe|clarify|remind)\b)|please\b)/i;

/** The owner's prompt asks something rather than asks for something done: it ends in "?" or
    opens with a question word, and is not a polite request ("Can you fix…?"). */
export function isQuestion(prompt: string | null | undefined): boolean {
  const text = (prompt ?? '').trim().replace(/^(?:hey|hi|hello|ok|okay|so|and|but|also|btw)\b[\s,!.:-]*/i, '');
  if (text === '' || POLITE_REQUEST.test(text)) return false;
  return /\?[\s)"'`*_]*$/.test(text) || ASKS.test(text);
}

/** A decision handed to the owner, in so many words. */
const DECISION = /\b(?:should i|shall i|do you want(?: me)?|would you like(?: me)?|want me to|which (?:one|option|approach|way|of these)\b[^.?!]*\b(?:you|prefer)|(?:please|can you|could you) (?:confirm|choose|pick|decide|approve)|let me know (?:which|whether|if you(?:'d| would)? (?:prefer|want me to|like me to))|your call|up to you|waiting (?:on|for) your)\b/i;
/** A closing courtesy is not a question for the owner: "Let me know if you need anything else." */
const COURTESY = /^(?:let me know if (?:you )?(?:need|have|want) (?:anything|any|more)|anything else\??|happy to help\b|hope (?:this|that) helps\b)/i;

/** The last paragraph of an answer, with code blocks and trailing markup taken off. */
function closing(answer: string): string {
  const prose = answer.replace(/```[\s\S]*?(?:```|$)/g, '\n\n').trim();
  const paragraphs = prose.split(/\n\s*\n/).map((p) => p.trim()).filter((p) => p !== '');
  return (paragraphs.at(-1) ?? '').replace(/[\s*_`)"'>]+$/, '');
}

/** The answer ends on a question or a decision for the owner. */
export function asksOwner(answer: string | null | undefined): boolean {
  const end = closing(answer ?? '');
  if (end === '') return false;
  const last = end.split(/(?<=[.!?])\s+/).at(-1) ?? end;
  if (COURTESY.test(last.replace(/^[-*>\s]+/, ''))) return false;
  return /\?$/.test(end) || DECISION.test(end);
}

/** Pictures, video or a running page in an answer: a markdown image, an image or video file, a
    screenshot or recording named, or a local preview address. */
const SHOWS = [
  /!\[[^\]]*\]\([^)]+\)/,
  /\.(?:png|jpe?g|gif|webp|avif|heic|svg|mp4|mov|webm|m4v)\b/i,
  /\b(?:screenshots?|screen ?recordings?|screen ?captures?|screencasts?)\b/i,
  /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::\d+)?\b/i,
];
/** Nothing was made to look at, in so many words. */
const SHOWS_NOTHING = /\b(?:no|not|n't|without|couldn't|could not|unable to) (?:take |capture |make |record |attach |produce )?(?:a |any )?(?:screenshots?|recordings?|video)\b/i;

/** The turn made something for the owner to look at: images in its tool results (`visuals`, from
    the transcript), or pictures, video or a preview named in its answer. */
export function showsSomething(s: Pick<Facts, 'lastAnswer' | 'answerEnd' | 'visuals'>): boolean {
  if (s.visuals === true) return true;
  const text = `${s.lastAnswer ?? ''}\n${s.answerEnd ?? ''}`;
  return !SHOWS_NOTHING.test(text) && SHOWS.some((re) => re.test(text));
}

/** A finished turn that answered the owner's question and changed nothing: news to read. */
export const answeredQuestion = (s: Pick<Facts, 'state' | 'need' | 'lastPrompt' | 'recentSteps'>): boolean =>
  s.state === 'needs_you' && s.need === 'reply' && isQuestion(s.lastPrompt) && !(s.recentSteps ?? []).some((step) => step.kind === 'edit');

/** Why a finished turn needs the owner, or null when it is simply done. */
export function replyReason(s: Facts): ReplyReason | null {
  if (s.state !== 'needs_you' || s.need !== 'reply') return null;
  if (asksOwner(s.answerEnd ?? s.lastAnswer)) return 'asks';
  if (answeredQuestion(s)) return 'answered';
  if (showsSomething(s)) return 'shows';
  return null;
}

/** The one rule: blocked or a finished turn with a reason is 'needs'; any other finished turn is
    'done'; a session not waiting at all is null. */
export function attentionOf(s: Facts): Attention {
  if (s.state !== 'needs_you') return null;
  if (s.need !== 'reply') return 'needs';
  return replyReason(s) === null ? 'done' : 'needs';
}

export const needsOwner = (s: Facts): boolean => attentionOf(s) === 'needs';

/** How many sessions really need the owner (the badge and title count). */
export const needsCount = (sessions: readonly Facts[]): number => sessions.filter(needsOwner).length;
