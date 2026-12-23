import { expect, it } from 'vitest';
import { zoneGeometry, PREVIEW_ID, type Box } from './zoneGeometry.ts';

const tile = (id: string, left: number, top: number, width: number, height: number) =>
  ({ id, left, top, col: 0, width, height });

it('packs a three-operation chain in dependency order and wraps it in a narrow zone', () => {
  const family = ['feature', 'build', 'verify', 'ship'];
  const cards = family.map((id, i) => ({ id, cardH: i ? 44 : 110, compact: i > 0 }));
  const sections = [{ name: 'Priority' as const, families: [family] }];
  const wide = zoneGeometry(cards, null, [], {}, 744, sections);
  const chips = family.slice(1).map(id => wide.boxes.get(id)!);
  expect(new Set(chips.map(c => c.top)).size).toBe(1);
  expect(chips[0]!.left).toBe(0);
  expect(chips[0]!.width).toBeLessThan(wide.boxes.get('feature')!.width);
  expect(chips[0]!.left + chips[0]!.width).toBeLessThan(chips[1]!.left);
  const narrow = zoneGeometry(cards, null, [], {}, 232, sections);
  expect(narrow.width).toBe(232);
  checkBounds(narrow);
});

it('keeps the section rule clear of a note beyond the last occupied column', () => {
  const cards = ['urgent', 'recent'].map(id => ({ id, cardH: 90 }));
  const sections = [{ name: 'Priority' as const, families: [['urgent']] },
    { name: 'Recent conversations' as const, families: [['recent']] }];
  const baseline = zoneGeometry(cards, null, [], {}, 768, sections);
  const note = tile('note', 550, baseline.headers[0]!.box.top, 130, 100);
  for (const available of [768, Infinity]) {
    const flow = zoneGeometry(cards, null, [note], {}, available, sections);
    const later = flow.headers[0]!.box;
    expect(later.left).toBe(0);
    expect(later.top).toBeGreaterThan(note.top + note.height);
    expect(flow.boxes.get('recent')!.top).toBeGreaterThan(later.top + later.height);
  }
});

function checkBounds(layout: ReturnType<typeof zoneGeometry>) {
  const boxes = [...layout.boxes.entries()];
  expect(layout.width).toBe(Math.max(0, ...boxes.map(([, b]) => b.left + b.width)));
  expect(layout.height).toBe(Math.max(0, ...boxes.map(([, b]) => b.top + b.height)));
  for (const [i, [id, a]] of boxes.entries()) {
    for (const [other, b] of boxes.slice(i + 1)) {
      const intersects = a.left < b.left + b.width && b.left < a.left + a.width &&
        a.top < b.top + b.height && b.top < a.top + a.height;
      expect(intersects, `${id} overlaps ${other}`).toBe(false);
    }
  }
}

it('fits a legacy default note to its visible edge and height', () => {
  const layout = zoneGeometry([], null, [{ id: 'note', col: 0, top: 0, width: 248, height: 152 }]);
  expect([layout.width, layout.height]).toEqual([248, 152]);
});

it('allows an exact side-by-side drop across the old column boundary', () => {
  for (const width of [128, 231, 232, 233, 248, 255, 256, 257, 489]) {
    const a = tile('note', 7, 24, width, 152);
    const b = tile('app', a.left + width, 24, 312, 208);
    const layout = zoneGeometry([], b, [a]);
    expect(layout.boxes.get('note')).toMatchObject({ left: 7, top: 24 });
    expect(layout.boxes.get(PREVIEW_ID)).toMatchObject({ left: b.left, top: 24 });
    checkBounds(layout);
  }
});

it('ignores legacy sizes on the pinned orchestrator and keeps attached threads together', () => {
  const cards = [{ id: 'orchestrator', cardH: 84, col: 0 }, { id: 'chat', cardH: 100, col: 1 }];
  for (const available of [232, 580, Infinity]) {
    for (const width of [160, 270, 480, 232]) {
      const frames = { orchestrator: { left: 14, top: 8, width, height: 72 } };
      const thread = { ...tile('thread', 0, 0, 232, 127), beside: 'orchestrator' };
      const flow = zoneGeometry(cards, null, [thread], frames, available, undefined, { orchestrator: 'orchestrator' });
      expect(flow.boxes.get('orchestrator')).toEqual({ left: 0, top: 0, width: 232, height: 84 });
      checkBounds(flow);
    }
  }
});

it('keeps mixed saved boxes disjoint and contained through repeated width and zone changes', () => {
  let seed = 513;
  const next = (max: number) => ((seed = (1664525 * seed + 1013904223) >>> 0) % max);
  for (let i = 0; i < 120; i++) {
    const cols = 1 + next(4);
    const cards = Array.from({ length: 7 }, (_, n) => ({ id: `s${n}`, col: n % cols, cardH: 64 + next(320) }));
    const make = (id: string) => tile(id, next(700), next(500), 128 + next(370), 64 + next(290));
    const tiles = [make('a'), make('b'), make('c'), { ...make('q'), beside: 's3' }];
    const frame: Box = make('frame');
    const layout = zoneGeometry(cards, make('preview'), tiles, { s1: frame }, cols * 256 - 24);
    expect(layout.boxes.size).toBe(cards.length + tiles.length + 1);
    checkBounds(layout);
  }
});

it('a shallow horizontal overlap lands at the adjoining edge', () => {
  const a = tile('a', 0, 0, 248, 152);
  const b = tile('b', 246, 0, 310, 200);
  const flow = zoneGeometry([], null, [a, b]);
  expect(flow.boxes.get('b')).toMatchObject({ left: 248, top: 0 });
  checkBounds(flow);
});

it('resizing a lower tile through its neighbour keeps the held corner and reflows the neighbour', () => {
  const upper = tile('old', 280, 0, 180, 140);
  const resize = { ...tile('resize', 12, 20, 320, 80), resizedAt: 1 };
  const flow = zoneGeometry([], null, [upper, resize]);
  expect(flow.boxes.get('resize')).toMatchObject({ left: 12, top: 20, width: 320 });
  expect(flow.boxes.get('old')!.top).toBeGreaterThanOrEqual(100);
  checkBounds(flow);
});

it('reserves the project corner before saved frames, a note or a live drop', () => {
  const cards = ['project', 'worker'].map((id, col) => ({ id, col, cardH: 90 }));
  const frames = { project: { left: 480, top: 310, width: 270, height: 155 },
    worker: { left: 710, top: 0, width: 232, height: 0 } };
  const note = { ...tile('note', 0, 0, 200, 100), resizedAt: 99 };
  const preview = tile('preview', 1050, 0, 232, 90);
  const family = [['project'], ['worker']];
  for (const sections of [undefined, [{ name: 'Recent conversations' as const, families: family }],
    [{ name: 'Priority' as const, families: family }]]) {
    const flow = zoneGeometry(cards, preview, [note], frames, 300, sections, { orchestrator: 'project' });
    expect(flow.boxes.get('project')).toEqual({ left: 0, top: 0, width: 232, height: 90 });
    expect(flow.boxes.get('note')!.top).toBeGreaterThan(90);
    expect(flow.boxes.get(PREVIEW_ID)!.left).toBe(1050);
    if (!sections) expect(flow.boxes.get('worker')).toMatchObject({ left: 710, top: 0 });
    checkBounds(flow);
  }
});

it('uses the extra columns of an explicitly widened section', () => {
  const cards = Array.from({ length: 6 }, (_, i) => ({ id: String(i), cardH: 80 }));
  const sections = [{ name: 'Priority' as const, families: cards.map(c => [c.id]) }];
  const wide = zoneGeometry(cards, null, [], {}, 5 * 256 - 24, sections, { orchestrator: '0' });
  expect(cards.map(c => wide.boxes.get(c.id)!.left)).toEqual([0, 256, 512, 768, 1024, 0]);
  checkBounds(wide);
});

it('fills measured gaps beside a fixed preview with generated diagrams and tidied cards', () => {
  const cards = Array.from({ length: 12 }, (_, i) => ({
    id: String(i), col: i % 4, cardH: i % 3 ? 170 : 44, compact: i % 3 === 0 && i > 0,
  }));
  const families = cards.map(c => [c.id]);
  const maps = ['plan', 'handoffs'].map(id => ({ ...tile(id, 0, 0, 334, 245), automatic: true }));
  const preview = tile('game', 0, 120, 312, 610);
  const frames = { '1': { left: 8, top: 4000, width: 280, height: 140, sizeOnly: true as const } };
  for (const width of [1186, 232]) {
    const flow = zoneGeometry(cards, preview, maps, frames, width, undefined, { orchestrator: '0', packedFamilies: families });
    expect(flow.boxes.size).toBe(15);
    expect(flow.boxes.get('0')).toMatchObject({ left: 0, top: 0 });
    expect(flow.boxes.get('1')).toMatchObject({ width: 232, height: 170 });
    expect(flow.boxes.get(PREVIEW_ID)).toMatchObject({ left: 0, top: 120 });
    expect(flow.width).toBeLessThanOrEqual(Math.max(width, 334)); // Only the indivisible map overflows.
    if (width === 1186) {
      for (const map of maps) {
        const box = flow.boxes.get(map.id)!;
        expect(box.top).toBe(0);
        expect(box.left).toBeGreaterThanOrEqual(preview.width + 24);
      }
    }
    checkBounds(flow);
  }
});

it('keeps late report measurements and a compact/full state change in the same section', () => {
  const cards = [{ id: 'project', cardH: 114 }, { id: 'operation', cardH: 44, compact: true }, { id: 'other', cardH: 170 }];
  const sections = [{ name: 'Priority' as const, families: [['project', 'operation']] },
    { name: 'Recent conversations' as const, families: [['other']] }];
  for (const h of [86, 650, 122]) for (const compact of [true, false]) {
    const measured = cards.map(c => c.id === 'operation' ? { ...c, compact, cardH: compact ? 44 : 162 } : c);
    const report = tile('report', 325, 2, 248, h);
    const flow = zoneGeometry(measured, null, [report], {}, 1022, sections, { orchestrator: 'project' });
    expect(flow.boxes.get('report')).toMatchObject({ left: 325, top: 2, height: h });
    expect(flow.boxes.get('operation')!.width).toBe(compact ? 172 : 232);
    expect(flow.headers[0]!.box.top).toBeGreaterThanOrEqual(flow.boxes.get('operation')!.top + (compact ? 44 : 162));
    expect(flow.boxes.get('other')!.top).toBeGreaterThan(flow.headers[0]!.box.top);
    expect(zoneGeometry(measured, null, [report], {}, 1022, sections, { orchestrator: 'project' })).toEqual(flow);
    checkBounds(flow);
  }
});

it('excludes all four sides from packing but includes them and attached threads in Fit', () => {
  const cards = ['project', 'a', 'b'].map(id => ({ id, cardH: 100, col: 0 }));
  const frames = {
    project: { outside: true as const, left: -480, top: 16, width: 232, height: 0 },
    a: { outside: true as const, left: 720, top: 12, width: 280, height: 90 },
  };
  const preview = { ...tile('preview', 0, -660, 440, 640), outside: true as const };
  const tiles = [
    { ...tile('note', 30, 520, 300, 180), outside: true as const },
    { ...tile('thread', 0, 0, 200, 140), beside: 'a' },
    { ...tile('app', -840, -120, 320, 560), outside: true as const },
  ];
  const families = [['b']];
  const sections = [{ name: 'Priority' as const, families }];
  for (const mode of ['manual', 'packed', 'grouped']) {
    const flow = zoneGeometry(cards, preview, tiles, frames, 480, mode === 'grouped' ? sections : undefined,
      { focused: true, orchestrator: 'project', packedFamilies: mode === 'packed' ? families : undefined });
    expect([flow.width, flow.height]).toEqual([232, 100]);
    expect(flow.boxes.get('b')).toMatchObject({ left: 0, top: 0 });
    expect(flow.boxes.get('project')).toMatchObject({ left: -480, top: 16, height: 100 });
    expect(flow.boxes.get('a')).toEqual({ outside: true, left: 720, top: 12, width: 232, height: 100 });
    expect(flow.boxes.get('thread')).toMatchObject({ left: 976, top: 12 });
    expect(flow.boxes.get(PREVIEW_ID)).toMatchObject({ top: -660 });
    expect(flow.extent).toEqual({ left: -840, top: -660, right: 1176, bottom: 700 });
  }
  const overview = zoneGeometry(cards, preview, tiles, frames, 480, undefined, { orchestrator: 'project' });
  expect(overview.extent).toBeNull();
  expect(overview.boxes.get('project')).toMatchObject({ left: 0, top: 0 });
  expect(overview.boxes.size).toBe(7);
  checkBounds(overview);
});

it('reserves the visible part of an outside frame through reflow without changing its saved place', () => {
  const cards = [{ id: 'project', col: 0, cardH: 112 }, { id: 'parked', col: 1, cardH: 211 },
    { id: 'chat', col: 1, cardH: 100 }];
  const frames = {
    parked: { outside: true as const, left: 255, top: -3, width: 232, height: 0 },
    chat: { sizeOnly: true as const, left: 256, top: 42, width: 346, height: 282 },
  };
  const families = [['project'], ['chat']];
  const options = { focused: true, orchestrator: 'project' };
  const sections = [{ name: 'Recent conversations' as const, families }];
  const wide = zoneGeometry(cards, null, [], frames, 900, sections, options);
  expect(wide.boxes.get('parked')).toMatchObject({ left: 255, top: -3, height: 211 });
  expect(wide.headers[0]!.box).toMatchObject({ left: 511, top: 0 });
  expect(wide.boxes.get('chat')).toMatchObject({ left: 511, top: 42 });
  expect(wide.extent).toEqual({ left: 0, top: -3, right: 743, bottom: 208 });

  for (const mode of ['manual', 'packed', 'grouped']) {
    for (const cardH of [211, 412]) {
      const measured = cards.map(c => c.id === 'parked' ? { ...c, cardH } : c);
      const flow = zoneGeometry(measured, null, [], frames, 610, mode === 'grouped' ? sections : undefined,
        { ...options, packedFamilies: mode === 'packed' ? families : undefined });
      // The chat now fits below the orchestrator beside the parked card.
      // Only manual columns require it to wait for the parked card's bottom.
      const chat = flow.boxes.get('chat')!;
      if (mode === 'manual') expect(chat.top).toBeGreaterThanOrEqual(cardH - 3 + 12);
      else {
        expect(chat.left + chat.width).toBeLessThanOrEqual(frames.parked.left);
        expect(chat.top).toBeGreaterThanOrEqual(112 + 12);
      }
      expect(flow.boxes.get('project')).toMatchObject({ left: 0, top: 0 });
      expect(flow.boxes.get('parked')).toEqual({ ...frames.parked, height: cardH });
    }
  }
});

it('ignores flush outside edges until a growing row reaches them, including in manual columns', () => {
  const parked = (id: string, left: number, top: number) => ({ ...tile(id, left, top, 232, 100), outside: true as const });
  const tiles = [parked('left', -232, 0), parked('above', 0, -100), parked('right', 232, 0), parked('below', 0, 100)];
  for (const packedFamilies of [undefined, [['a']]]) {
    const layout = (cardH: number) => zoneGeometry([{ id: 'a', cardH }], null, tiles, {}, 232, undefined,
      { focused: true, packedFamilies });
    const flush = layout(100);
    expect([flush.width, flush.height]).toEqual([232, 100]);
    expect(flush.extent).toEqual({ left: -232, top: -100, right: 464, bottom: 200 });
    expect(layout(101).boxes.get('a')).toMatchObject({ left: 0, top: 212 });
  }
});

it('keeps unrelated manual anchors and distant parked previews clear of the section divider', () => {
  const cards = [{ id: 'a', cardH: 100 }, { id: 'b', cardH: 100 }];
  const preview = { ...tile('run', 800, 0, 400, 900), outside: true as const };
  const frames = { b: { left: 315, top: 17, width: 280, height: 95 } };
  const manual = zoneGeometry(cards, preview, [], frames, 600, undefined, { focused: true });
  expect(manual.boxes.get('b')).toEqual({ left: 315, top: 17, width: 232, height: 100 });
  const sections = [{ name: 'Priority' as const, families: [['a']] },
    { name: 'Recent conversations' as const, families: [['b']] }];
  const flow = zoneGeometry(cards, preview, [], frames, 600, sections, { focused: true });
  expect(flow.headers[0]!.box.top).toBe(116);
  expect(flow.extent?.right).toBe(1200);
});
