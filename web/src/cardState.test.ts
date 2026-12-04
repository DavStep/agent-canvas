// One state for the plate and the word: every state a card can be in, its plate and its word
// resolved to the colour token the CSS gives them, and the two held equal.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { SessionView } from '../../shared/types.ts';
import { CARD_STATES, cardStateKey, type CardStateKey } from './cardState.ts';
import { session } from './testSession.ts';
import { Card } from './components/Card.tsx';
import { CardIcon } from './components/CardIcon.tsx';
import { BoardTotal } from './components/BoardShell.tsx';
import { railGroups } from './chat/Rail.tsx';
import { needsCount } from '../../shared/attention.ts';

const NOW = 1_800_000_000_000;
const css = (f: string) => readFileSync(path.resolve(import.meta.dirname, f), 'utf8');
const THEME = css('theme.css');
const MICRO = css('micro/micro.css');
const APP = css('app.css');

/** A token followed through its aliases (`--done-ink: var(--live)` is --live). */
function resolve(token: string): string {
  const alias = new RegExp(`${token}:\\s*var\\((--[\\w-]+)\\)`).exec(THEME);
  return alias ? resolve(alias[1]!) : token;
}
const colourOf = (rules: string, selector: RegExp): string | null => {
  let found: string | null = null;
  for (const [, sel, body] of rules.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!sel!.split(',').some((one) => selector.test(one.trim()))) continue;
    const colour = /(?:^|;)\s*color:\s*var\((--[\w-]+)\)/.exec(body!);
    if (colour) found = colour[1]!;
  }
  return found ? resolve(found) : null;
};
const plateColour = (plate: string) => colourOf(MICRO, new RegExp(`^\\.mx\\.is-${plate}$`));
/** The word's colour: the last rule for any of its tone classes, else `.request-state`'s own. */
const wordColour = (tone: string): string | null => {
  let found = colourOf(APP, /^\.request-state$/);
  for (const cls of tone.split(' ').filter(Boolean)) found = colourOf(APP, new RegExp(`^\\.request-state\\.${cls}$`)) ?? found;
  return found;
};

const edit = { kind: 'edit' as const, label: 'Edit card.tsx', status: 'done' as const };
const reply = (patch: Partial<SessionView>) => session({ id: 'x', state: 'needs_you', need: 'reply', lastPrompt: 'Restyle the card', lastAnswer: 'Restyled it.', ...patch });

/** One session in each state. */
const EVERY: Record<CardStateKey, SessionView> = {
  working: session({ id: 'x', state: 'working', activity: 'Editing Card.tsx' }),
  approval: session({ id: 'x', state: 'needs_you', need: 'permission', activity: 'Wants to run: npm test' }),
  question: session({ id: 'x', state: 'needs_you', need: 'question', activity: 'Merge it?' }),
  terminal: session({ id: 'x', state: 'needs_you', need: 'terminal' }),
  plan: reply({ outcome: { kind: 'planned', declared: true } }),
  asks: reply({ lastAnswer: 'Fixed the card.\n\nShould I also update the docs?', recentSteps: [edit] }),
  blocked: reply({ activity: 'Blocked', lastAnswer: '-10005: noWindowsAvailable. Agent Canvas is running, but no window opened.', outcome: { kind: 'blocked', declared: true } }),
  // Regression (codex:01a23644): an answer the agent declared, to a prompt that was not a question,
  // read "Answered" in blue beside an amber plate.
  answered: reply({ lastAnswer: 'Claude made a second change after 7c1bf1a.\n\nSuggestion: improve the caption.', outcome: { kind: 'answer', declared: true } }),
  look: reply({ look: [{ kind: 'image', path: '/x/after.png' }] as SessionView['look'] }),
  unchecked: reply({ recentSteps: [edit], outcome: { kind: 'unverified', declared: false } }),
  done: reply({ outcome: { kind: 'verified', declared: false } }),
  delegated: reply({ lastAnswer: 'Sent the restyle to the card session.', handoffs: [{ id: 'y', name: 'Card restyle' }] }),
  interrupted: session({ id: 'x', state: 'needs_you', need: 'interrupted', interruption: { kind: 'killed', reason: 'Its process ended', at: NOW - 1000, resetsAt: null } }),
  ready: session({ id: 'x', state: 'needs_you', need: 'interrupted', interruption: { kind: 'limit', reason: 'Usage limit', at: NOW - 9000, resetsAt: NOW - 1000 } }),
  idle: session({ id: 'x', state: 'idle' }),
  unknown: session({ id: 'x', state: 'unknown', rawStatus: 'compacting' }),
};

const render = (s: SessionView) => renderToStaticMarkup(createElement(Card, { session: s, selected: false, now: NOW, onSelect() {} }));

describe('a card wears one state: its plate and its word never disagree', () => {
  for (const [key, s] of Object.entries(EVERY) as [CardStateKey, SessionView][]) {
    it(key, () => {
      expect(cardStateKey(s, NOW)).toBe(key);
      const look = CARD_STATES[key];
      const html = render(s);
      expect(html).toContain(`class="mx is-${look.plate}"`);
      expect(html).toMatch(new RegExp(`<article class="card ${look.card}[ "]`));
      const plate = plateColour(look.plate);
      expect(plate).not.toBeNull();
      if (s.state === 'needs_you') {
        // The word is the state's, in the plate's colour.
        const tone = /class="request-state([^"]*)"/.exec(html)?.[1]?.trim() ?? null;
        expect(tone).toBe(look.tone);
        expect(wordColour(look.tone)).toBe(plate);
        if (key !== 'interrupted') expect(html).toContain(`>${look.word}</span>`);
      } else if (key === 'working') {
        expect(colourOf(APP, /^\.card\.is-working \.card-summary > \.state$/)).toBe(plate);
      } else {
        expect(html).toContain(`<span class="chip">${look.word}</span>`);
        expect(plate).toBe('--muted');
      }
    });
  }

  it('blocked: plate, word and reason all in the interruption red, the reason with the alert mark', () => {
    const html = render(EVERY.blocked);
    expect(plateColour('interrupted')).toBe('--interrupt-ink');
    expect(colourOf(APP, /^\.is-interrupted \.run-step\.is-current \.card-icon$/)).toBe('--interrupt-ink');
    const reason = /<li[^>]*class="run-step is-current"[^>]*>(.*?)<\/li>/.exec(html)?.[1] ?? '';
    expect(reason).toContain(renderToStaticMarkup(createElement(CardIcon, { name: 'alert' })));
  });

  it('the rail groups each row as its card reads: what waits on the owner under Needs you, never under Done', () => {
    const all = Object.entries(EVERY).map(([k, s]) => ({ ...s, id: k }));
    const groups = Object.fromEntries(railGroups(all).map((g) => [g.key, g.sessions.map((s) => s.id)]));
    // Answered counts as needing the owner (their call), so it sits under Needs you, in its blue.
    expect(groups.needs).toEqual(['approval', 'question', 'terminal', 'plan', 'asks', 'blocked', 'answered']);
    expect(groups.unchecked).toEqual(['unchecked']);
    expect(groups.done).toEqual(['look', 'done', 'delegated']);
    expect(groups.interrupted).toEqual(['interrupted', 'ready']);
    // The top bar's "N need you" is the rail's Needs you and Interrupted groups together.
    expect(needsCount(all)).toBe(groups.needs!.length + groups.interrupted!.length);
  });
});

describe('a top-bar count', () => {
  it('at zero: an unlit plate and a muted word; above zero: lit in its colour', () => {
    for (const state of ['needs', 'working'] as const) {
      const zero = renderToStaticMarkup(createElement(BoardTotal, { state, n: 0, label: 'x' }));
      expect(zero).toContain('class="board-total"');
      expect(zero).toContain(`class="mx is-${state} is-quiet"`);
      expect(zero).not.toContain('class="on');
      const some = renderToStaticMarkup(createElement(BoardTotal, { state, n: 2, label: 'x' }));
      expect(some).toContain('class="board-total is-on"');
      expect(some).toContain('class="on');
    }
  });
});

describe('a card says the word its chat says', () => {
  it('a finished, checked turn reads Done on a conversation card too, never a card-only "New reply"', () => {
    const html = renderToStaticMarkup(createElement(Card, { session: EVERY.done, selected: false, now: NOW, onSelect() {}, conversation: { pinned: false } }));
    expect(html).toContain('>Done</span>');
    expect(html).not.toContain('New reply');
  });
});
