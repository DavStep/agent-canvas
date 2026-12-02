import { expect, it } from 'vitest';
import { arrangeMoves } from './arrangeZones.ts';
import { session } from '../testSession.ts';
import type { ZoneGroup } from '../components/JumpBox.tsx';
import type { SessionView } from '../../../shared/types.ts';

const box = (id: string, w = 100, h = 100) => ({ id, x: -10, y: 20, w, h });
const group = (id: string, patch: Partial<SessionView> = {}): ZoneGroup => ({
  zone: { id, name: id, kind: 'custom', folder: null, hueIndex: 0, x: -10, y: 20 },
  cards: [session({ id: 'chat-' + id, ...patch })],
});

it('orders pins and attention first, then activity, using stable ties even after another arrange', () => {
  const groups = [group('old'), group('recent', { lastPromptAt: 10 }), group('owner'),
    group('approval', { state: 'needs_you', need: 'permission', stateSince: 1 }), group('pinned')];
  const boxes = groups.map(g => box(g.zone.id));
  const choices = { messages: { 'chat-owner': 11 }, pins: ['chat-pinned'], manualZones: [] };
  const pack = (input: typeof boxes) => arrangeMoves(input, groups, new Map(), 2, 32, choices);
  const moves = pack(boxes);
  expect(moves.map(m => m.id)).toEqual(['approval', 'pinned', 'owner', 'recent', 'old']);
  expect([...moves].sort((a, b) => a.to.y - b.to.y || a.to.x - b.to.x)).toEqual(moves);
  expect(pack(boxes.reverse())).toEqual(moves);
  expect(pack(moves.map(m => ({ ...box(m.id), ...m.to })))).toEqual([]);
});

it('fills space under a shorter neighbour, keeping the gap and exact saved positions for undo', () => {
  const boxes = [box('a', 100, 400), box('b'), box('c')];
  const moves = arrangeMoves(boxes, boxes.map(b => group(b.id)), new Map([['c', { x: 3, y: 4 }]]), 0.8, 32);
  expect(moves.map(m => m.to)).toEqual([{ x: 0, y: 0 }, { x: 132, y: 0 }, { x: 132, y: 132 }]);
  expect(moves[2]!.from).toEqual({ x: 3, y: 4 });
});

it('prefers a linked neighbour among equally compact placements', () => {
  const boxes = [box('a'), box('b'), box('c')];
  const groups = boxes.map(b => group(b.id));
  const move = (links: { from: string; to: string }[]) =>
    arrangeMoves(boxes, groups, new Map(), 1.5, 32, undefined, links)[2]!.to;
  expect(move([])).toEqual({ x: 0, y: 132 });
  expect(move([{ from: 'chat-b', to: 'chat-c' }])).toEqual({ x: 132, y: 132 });
});

it.each([32, 64])('leaves at least %i board pixels between every pair of mixed-size zones', gap => {
  expect(arrangeMoves([], [], new Map(), 1, gap)).toEqual([]);
  expect(arrangeMoves([box('a', 32000)], [group('a')], new Map(), 1, gap)[0]!.to).toEqual({ x: 0, y: 0 });
  const boxes = Array.from({ length: 75 }, (_, n) => box(String(n), n === 15 ? 32000 : 150 + (n * 53) % 700, 90 + (n * 67) % 450));
  const moves = new Map(arrangeMoves(boxes, boxes.map(b => group(b.id)), new Map(), 1.5, gap).map(m => [m.id, m.to]));
  const placed = boxes.map(b => ({ ...b, ...moves.get(b.id) }));
  for (const [i, a] of placed.entries()) for (const b of placed.slice(i + 1)) {
    expect(a.x + a.w + gap <= b.x || b.x + b.w + gap <= a.x || a.y + a.h + gap <= b.y || b.y + b.h + gap <= a.y).toBe(true);
  }
});
