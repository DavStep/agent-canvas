// A session's state as the board shows it, derived once: the word, its tone, its icon and the dot
// plate beside it all come from here, so a card can never pair an amber plate with a blue
// "Answered" or a red "Blocked". The card (Card.tsx), its infrastructure chip (InfraChip.tsx) and
// the Sessions rail (chat/Rail.tsx) read it. Colours are the existing tokens: the plate's in
// micro/micro.css, the word's in app.css; `ink` names the family both of them use.
import type { SessionView } from '../../shared/types.ts';
import { isInterrupted, limitReady } from '../../shared/interruption.ts';
import { attentionOf, delegated, replyReason, type ReplyReason } from '../../shared/attention.ts';
import type { MatrixState } from './micro/MatrixGlyph.tsx';
import type { CardIconName } from './components/CardIcon.tsx';

export type CardStateKey =
  | 'working' | 'approval' | 'question' | 'terminal' | 'plan' | 'asks' | 'blocked' | 'answered' | 'look' | 'unchecked' | 'done' | 'delegated'
  | 'interrupted' | 'ready' | 'idle' | 'unknown';

/** The colour family a state wears, on its plate and its word alike. */
export type Ink = 'working' | 'needs' | 'answered' | 'look' | 'done' | 'unchecked' | 'interrupted' | 'idle';

export interface CardState {
  key: CardStateKey;
  /** The state word ("Answered", "Plan ready"); an interruption's own label is the caller's (it counts down). */
  word: string;
  ink: Ink;
  plate: MatrixState;
  /** The word's own icon; null where the state line draws a dot instead (working, interrupted, ready, idle). */
  icon: CardIconName | null;
  /** Classes on the state word (`.request-state`). */
  tone: string;
  /** Classes on the card. */
  card: string;
}

type Look = Omit<CardState, 'key' | 'word'>;

/** Every state's look. The plate and the word take the same ink (cardState.test.ts holds them to it). */
export const CARD_STATES: Record<CardStateKey, { word: string } & Look> = {
  working: { word: 'Working', ink: 'working', plate: 'working', icon: null, tone: '', card: 'is-working' },
  approval: { word: 'Approval requested', ink: 'needs', plate: 'needs', icon: 'approval', tone: 'is-needs', card: 'is-needs' },
  question: { word: 'Question', ink: 'needs', plate: 'needs', icon: 'question', tone: 'is-needs', card: 'is-needs' },
  terminal: { word: 'Terminal prompt', ink: 'needs', plate: 'needs', icon: 'command', tone: 'is-needs', card: 'is-needs' },
  // A plan waiting for its go-ahead, and a finished answer that asks the owner: the request's amber.
  plan: { word: 'Plan ready', ink: 'needs', plate: 'needs', icon: 'read', tone: 'is-needs is-plan', card: 'is-needs is-plan' },
  asks: { word: 'Asks you', ink: 'needs', plate: 'needs', icon: 'question', tone: 'is-needs is-asks', card: 'is-needs is-asks' },
  // Blocked stops like an interruption: red, the "×" plate and the alert mark.
  blocked: { word: 'Blocked', ink: 'interrupted', plate: 'interrupted', icon: 'alert', tone: 'is-interrupted is-blocked', card: 'is-interrupted is-blocked' },
  answered: { word: 'Answered', ink: 'answered', plate: 'answered', icon: 'message', tone: 'is-answered', card: 'is-answered' },
  look: { word: 'To look at', ink: 'look', plate: 'look', icon: 'look', tone: 'is-done is-look', card: 'is-done is-look' },
  unchecked: { word: 'Unchecked', ink: 'unchecked', plate: 'unchecked', icon: 'alert', tone: 'is-unchecked', card: 'is-done is-unchecked' },
  done: { word: 'Done', ink: 'done', plate: 'done', icon: 'done', tone: 'is-done', card: 'is-done' },
  // Done here, its work handed to other sessions: the chat's closing divider says Delegated too.
  delegated: { word: 'Delegated', ink: 'done', plate: 'done', icon: 'done', tone: 'is-done', card: 'is-done' },
  interrupted: { word: 'Interrupted', ink: 'interrupted', plate: 'interrupted', icon: null, tone: 'is-interrupted', card: 'is-interrupted' },
  // A limit that has reset: calm green, waiting for Continue.
  ready: { word: 'Ready to continue', ink: 'done', plate: 'done', icon: null, tone: 'is-ready-continue', card: 'is-ready-continue' },
  idle: { word: 'Idle', ink: 'idle', plate: 'idle', icon: null, tone: '', card: 'is-idle' },
  unknown: { word: 'Unknown', ink: 'idle', plate: 'idle', icon: null, tone: '', card: 'is-idle is-unknown' },
};

const FINISHED: Record<ReplyReason, CardStateKey> = {
  blocked: 'blocked', plan: 'plan', asks: 'asks', answered: 'answered', shows: 'look', unchecked: 'unchecked',
};

type Facts = Parameters<typeof attentionOf>[0] & Pick<SessionView, 'state' | 'need' | 'outcome' | 'interruption'> & Pick<SessionView, 'stopped'>;

/** Which state a session is in, as the board shows it. */
export function cardStateKey(s: Facts, now: number): CardStateKey {
  if (s.state === 'working') return 'working';
  if (isInterrupted(s)) return s.interruption && limitReady(s.interruption, now) ? 'ready' : 'interrupted';
  if (s.state === 'idle') return 'idle';
  if (s.state !== 'needs_you') return 'unknown';
  switch (s.need) {
    case 'permission': return 'approval';
    case 'terminal': return 'terminal';
    // A question a finished answer asks says Plan ready when the turn only planned: it is its go-ahead.
    case 'question': return s.outcome?.kind === 'planned' ? 'plan' : 'question';
    default: {
      const why = replyReason(s);
      // The same word the chat's closing divider gives the turn (chat/Thread.tsx turnEnding).
      if (why === null) return delegated(s) ? 'delegated' : 'done';
      return FINISHED[why];
    }
  }
}

export function cardStateOf(s: Facts, now: number): CardState {
  const key = cardStateKey(s, now);
  if (key === 'idle' && s.stopped) return { key, ...CARD_STATES[key], word: 'Stopped' };
  return { key, ...CARD_STATES[key] };
}
