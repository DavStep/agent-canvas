import { describe, expect, it } from 'vitest';
import { clearStage, describeStage, EMPTY_STAGE, lightUp, pinCard, showCard } from './stage.ts';

describe('the stage', () => {
  it('holds three loose cards; a fourth takes off the one touched longest ago', () => {
    let s = EMPTY_STAGE;
    s = showCard(s, 'session', 's1', '7d', 1).state;
    s = showCard(s, 'session', 's2', '7d', 2).state;
    s = showCard(s, 'usage', null, '7d', 3).state;
    // s1 talked about again: s2 is now the oldest.
    s = lightUp(s, { key: 'session:s1', kind: 'session', id: 's1', name: 'One' }, 4);
    const r = showCard(s, 'threads', null, '7d', 5);
    expect(r.dropped).toEqual(['session-s2']);
    expect(r.state.cards.map((c) => c.id)).toEqual(['session-s1', 'usage', 'threads']);
  });

  it('showing a card again brings it forward instead of adding it twice', () => {
    let s = showCard(EMPTY_STAGE, 'zone', 'folder:alpha', '7d', 1).state;
    s = showCard(s, 'zone', 'folder:alpha', '7d', 2).state;
    expect(s.cards).toHaveLength(1);
    expect(s.cards[0]!.id).toBe('zone-alpha');
  });

  it('"pin that" pins the card talked about last; pinned cards survive a clear', () => {
    let s = showCard(EMPTY_STAGE, 'session', 's1', '7d', 1).state;
    s = showCard(s, 'usage', null, '30d', 2).state;
    const pinned = pinCard(s, null, 3);
    expect(pinned.card?.id).toBe('usage');
    s = pinned.state;
    const cleared = clearStage(s, null);
    expect(cleared.removed).toEqual(['session-s1']);
    expect(cleared.state.cards.map((c) => c.id)).toEqual(['usage']);
    expect(clearStage(cleared.state, null, true).state.cards).toEqual([]);
    // Pinned cards do not count against the three.
    s = cleared.state;
    for (const [i, id] of ['a', 'b', 'c', 'd'].entries()) s = showCard(s, 'session', id, '7d', 10 + i).state;
    expect(s.cards.map((c) => c.id)).toEqual(['usage', 'session-b', 'session-c', 'session-d']);
  });

  it('reads out what is up and lit', () => {
    let s = showCard(EMPTY_STAGE, 'usage', null, '7d', 1).state;
    s = lightUp(s, { key: 'zone:z', kind: 'zone', id: 'z', name: 'alpha' }, 2);
    expect(describeStage(s, () => 'Usage, 7 days')).toBe('On the stage: usage (usage): Usage, 7 days. Lit on the canvas: zone "alpha".');
    expect(describeStage(EMPTY_STAGE, () => '')).toBe('The stage is empty. Nothing is lit on the canvas.');
  });
});
