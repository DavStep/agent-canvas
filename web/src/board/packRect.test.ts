import { describe, expect, it } from 'vitest';
import { zoneGeometry } from './zoneGeometry.ts';
import { COLUMN_STEP } from '../../../shared/cardSlots.ts';

describe('reading order', () => {
  it('fills the top row left to right before the next row, whatever the card heights', () => {
    const cards = [{ id: 'a', cardH: 300 }, { id: 'b', cardH: 120 }, { id: 'c', cardH: 200 }, { id: 'd', cardH: 100 }, { id: 'e', cardH: 100 }];
    const flow = zoneGeometry(cards, null, [], {}, 3 * COLUMN_STEP, [{ name: 'Priority', families: cards.map(c => [c.id]) }]);
    const at = (id: string) => flow.boxes.get(id)!;
    expect(['a', 'b', 'c'].map(id => at(id).top)).toEqual([0, 0, 0]);
    expect(['a', 'b', 'c'].map(id => at(id).left)).toEqual([0, COLUMN_STEP, 2 * COLUMN_STEP]);
    // The short cards' gaps stay empty: the next row starts below the tallest card of the first.
    expect(at('d')).toMatchObject({ left: 0, top: at('e').top });
    expect(at('d').top).toBeGreaterThan(300);
    expect(at('e').left).toBe(COLUMN_STEP);
  });

  it('flows around the orchestrator without going back into a gap', () => {
    const cards = [{ id: 'project', cardH: 120 }, { id: 'a', cardH: 260 }, { id: 'b', cardH: 260 }, { id: 'c', cardH: 260 }];
    const flow = zoneGeometry(cards, null, [], {}, 3 * COLUMN_STEP,
      [{ name: 'Priority', families: [['project'], ['a'], ['b'], ['c']] }], { orchestrator: 'project' });
    const at = (id: string) => flow.boxes.get(id)!;
    expect([at('a').top, at('b').top]).toEqual([0, 0]);
    expect([at('a').left, at('b').left]).toEqual([COLUMN_STEP, 2 * COLUMN_STEP]);
    // Under the short orchestrator there is room, but c comes after b: it starts the next row.
    expect(at('c')).toMatchObject({ left: 0 });
    expect(at('c').top).toBeGreaterThan(260);
  });

  it('starts the second row under a tall orchestrator, at the left edge', () => {
    const cards = [{ id: 'project', cardH: 600 }, { id: 'a', cardH: 200 }, { id: 'b', cardH: 200 }, { id: 'c', cardH: 200 }, { id: 'd', cardH: 200 }];
    const flow = zoneGeometry(cards, null, [], {}, 3 * COLUMN_STEP,
      [{ name: 'Priority', families: [['project'], ['a'], ['b'], ['c'], ['d']] }], { orchestrator: 'project' });
    const at = (id: string) => flow.boxes.get(id)!;
    // The first row runs right from the orchestrator.
    expect([at('a'), at('b')].map(box => [box.left, box.top])).toEqual([[COLUMN_STEP, 0], [2 * COLUMN_STEP, 0]]);
    // The second row starts right under the orchestrator, not beside it.
    expect(at('c').left).toBe(0);
    expect(at('c').top).toBeGreaterThan(600);
    expect(at('d')).toMatchObject({ left: COLUMN_STEP, top: at('c').top });
  });

  it('fills the space beside a tall preview under the orchestrator', () => {
    const cards = [{ id: 'project', cardH: 80 }, ...['a', 'b', 'c', 'd'].map(id => ({ id, cardH: 160 }))];
    const preview = { col: 0, top: 92, left: 0, width: 232, height: 540 };
    const flow = zoneGeometry(cards, preview, [], {}, 3 * COLUMN_STEP,
      [{ name: 'Priority', families: cards.map(c => [c.id]) }], { orchestrator: 'project' });
    const at = (id: string) => flow.boxes.get(id)!;
    expect([at('a'), at('b')].map(box => [box.left, box.top])).toEqual([[COLUMN_STEP, 0], [2 * COLUMN_STEP, 0]]);
    // The second row starts beside the preview, not below it.
    expect(at('c')).toMatchObject({ left: COLUMN_STEP, top: 160 + 12 });
    expect(at('d')).toMatchObject({ left: 2 * COLUMN_STEP, top: 160 + 12 });
  });
});
