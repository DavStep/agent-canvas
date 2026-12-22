// Whether a session needs the owner, or is only done. The reader marks every finished turn as
// waiting (need 'reply': "finished, not opened yet"); most of those are plain completions with
// nothing to check. A finished turn needs the owner only when its words say so: it ends on a
// question or a decision for them, it answered a question they asked, or it made something to
// look at (screenshots, images, video, a running preview). Blocked sessions (an approval, a
// question, a terminal prompt, an interruption) always need the owner.
// One rule for every place that says "Needs you": the Needs-you strip and its globe, the canvas
// agent's orb, the top bar's count, the window title and the Dock badge. Pure and cheap: no
// `node:` imports, plain string tests over what the snapshot already carries.
import type { LookItem, SessionView } from './types.ts';
import type { Outcome } from './outcome.ts';

/** 'needs': the owner should act or answer (amber); 'look': finished with something made to look
    at (purple); 'done': finished, nothing to check (green); null: none of these. */
export type Attention = 'needs' | 'look' | 'done' | null;
/** Why a finished turn's card says more than Done: it asks the owner, it only planned (Plan ready,
    waiting for a go-ahead), it is blocked, it answered them, it has something to show, or it
    changed files no check followed (Unchecked: finished, not a request). */
export type ReplyReason = 'asks' | 'plan' | 'blocked' | 'answered' | 'shows' | 'unchecked';

/** What the rule reads; a caller that knows only the state and need gets the blocked/done split. */
export type AttentionFacts = Pick<SessionView, 'state' | 'need'> &
  Partial<Pick<SessionView, 'lastPrompt' | 'lastAnswer' | 'recentSteps' | 'answerEnd' | 'look' | 'handoffs' | 'outcome' | 'ownerChecked'>>;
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

/** The turn made something for the owner to look at: files it wrote, screenshots a tool returned or
    a running preview, found by the transcript reader (server/adapter/look.ts) from what happened,
    never from the answer's words ("screenshots", a path, "I'll save…" are not something to see). */
export function showsSomething(s: Pick<Facts, 'look'>): boolean {
  return (s.look?.length ?? 0) > 0;
}

/** A finished turn that answered the owner's question and changed nothing: news to read. A turn
    that handed the work to other sessions answered nothing yet: it is delegated, done. */
export const answeredQuestion = (s: Pick<Facts, 'state' | 'need' | 'lastPrompt' | 'recentSteps' | 'handoffs'>): boolean =>
  s.state === 'needs_you' && s.need === 'reply' && isQuestion(s.lastPrompt) && !(s.recentSteps ?? []).some((step) => step.kind === 'edit')
  && !(s.handoffs?.length);

/** The turn handed its work to other sessions (shared/delegation.ts). */
export const delegated = (s: Pick<Facts, 'handoffs'>): boolean => (s.handoffs?.length ?? 0) > 0;

/** Why a finished turn's card says more than Done, or null when it is simply done. */
export function replyReason(s: Facts): ReplyReason | null {
  if (s.state !== 'needs_you' || s.need !== 'reply') return null;
  // A delegated turn's own outcome is "nothing changed here": it is done, its work is elsewhere.
  const reason = finishedReason({ asks: asksOwner(s.answerEnd ?? s.lastAnswer), outcome: delegated(s) ? undefined : s.outcome,
    answered: answeredQuestion(s), shows: showsSomething(s) });
  return s.ownerChecked && reason === 'unchecked' ? null : reason;
}

/** The order the words win in, for a card and the chat's closing divider alike: what the turn
    amounts to when it waits on the owner (shared/outcome.ts): Blocked, Plan ready, also when the
    answer ends on a question (a plan's question is its go-ahead); else a question for the owner;
    an answer (one the owner asked for, or one the agent declared); something to look at; changed
    files no check followed (Unchecked). Only "Done" is left for work changed and checked. */
export function finishedReason(f: { asks: boolean; outcome?: Outcome; answered: boolean; shows: boolean }): ReplyReason | null {
  const kind = f.outcome?.kind;
  if (kind === 'blocked') return 'blocked';
  if (kind === 'planned') return 'plan';
  if (f.asks) return 'asks';
  const changed = kind === 'verified' || kind === 'unverified';
  if (!changed && (f.answered || (kind === 'answer' && f.outcome!.declared))) return 'answered';
  if (f.shows) return 'shows';
  if (kind === 'unverified') return 'unchecked';
  return null;
}

/** The one rule: blocked, or a finished turn that asks or answers the owner, only planned (Plan
    ready) or says it is blocked, is 'needs'; a finished turn that made something to look at is
    'look'; any other finished turn (Unchecked included) is 'done'; a session not waiting at all is null. */
export function attentionOf(s: Facts): Attention {
  if (s.state !== 'needs_you') return null;
  if (s.need !== 'reply') return 'needs';
  const why = replyReason(s);
  return why === null || why === 'unchecked' ? 'done' : why === 'shows' ? 'look' : 'needs';
}

export const needsOwner = (s: Facts): boolean => attentionOf(s) === 'needs';

/** A turn held open on the owner: a permission, a question or a terminal prompt it waits on before
    it can go on. A question a finished answer asks is no such hold: that session is idle, a
    message (theirs or an agent's) reaches it, and it counts as finished for what follows it. */
export const holdsTurn = (s: Pick<SessionView, 'state' | 'need' | 'askedInAnswer'>): boolean =>
  s.state === 'needs_you' && (s.need === 'permission' || s.need === 'terminal' || (s.need === 'question' && !s.askedInAnswer));

/** How many sessions really need the owner (amber: the top bar's count and the window title). */
export const needsCount = (sessions: readonly Facts[]): number => sessions.filter(needsOwner).length;
/** How many have something to look at (purple). */
export const lookCount = (sessions: readonly Facts[]): number => sessions.filter((s) => attentionOf(s) === 'look').length;

const fileName = (p: string): string => p.slice(p.lastIndexOf('/') + 1);
const folderOf = (p: string): string => p.slice(0, Math.max(1, p.lastIndexOf('/')));
/** A path as the owner reads it: their home folder as "~". */
export const shortPath = (p: string): string => p.replace(/^\/Users\/[^/]+(?=\/|$)/, '~');
/** A folder short enough for a card's line: past 40 characters, its last two folders. */
const shortFolder = (p: string): string => {
  const short = shortPath(p);
  return short.length <= 40 ? short : `…/${short.split('/').slice(-2).join('/')}`;
};
const plural = (n: number, one: string, many: string): string => (n === 1 ? `${/^[aeiou]/.test(one) ? 'an' : 'a'} ${one}` : `${n} ${many}`);

/** What there is to look at, in a few words: "3 screenshots in ~/shots", "after.png",
    "a video and 2 images", "Preview at localhost:5173". */
export function lookSummary(items: readonly LookItem[] | null | undefined): string {
  const list = items ?? [];
  const parts: string[] = [];
  const files = list.filter((i) => i.kind !== 'preview');
  if (files.length > 0) {
    const videos = files.filter((i) => i.kind === 'video').length;
    const images = files.length - videos;
    const shots = files.some((i) => i.kind === 'image' && (!i.path || /shot|screen|capture/i.test(fileName(i.path))));
    const paths = files.flatMap((i) => (i.path ? [i.path] : []));
    if (files.length === 1 && paths.length === 1) parts.push(fileName(paths[0]!));
    else {
      const what = [videos ? plural(videos, 'video', 'videos') : '', images ? plural(images, shots ? 'screenshot' : 'image', shots ? 'screenshots' : 'images') : '']
        .filter(Boolean).join(' and ');
      const folders = new Set(paths.map(folderOf));
      parts.push(paths.length === files.length && folders.size === 1 ? `${what} in ${shortFolder([...folders][0]!)}` : what);
    }
  }
  const preview = list.find((i) => i.kind === 'preview' && i.url);
  if (preview) parts.push(`Preview at ${preview.url!.replace(/^https?:\/\//, '').replace(/\/$/, '')}`);
  const text = parts.join(' · ');
  return /^an? /.test(text) ? `A${text.slice(1)}` : text;
}
