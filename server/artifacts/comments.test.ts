import { describe, expect, test } from 'vitest';
import type { ChatItem, ImageRef } from '../../shared/chat.ts';
import {
  anchorLabel, commentIdsIn, describeRegion, diffQuotes, findDiffLines, findQuote, lineRange, lookTab, regionOf, steeringMessage, tabsOf, textAnchor,
  EMPTY_COUNTS, type CommentAnchor, type CommentThread, type DiffQuote,
} from '../../shared/artifacts.ts';
import type { QueuedRun, RunView } from '../../shared/runs.ts';
import type { SessionView } from '../../shared/types.ts';
import type { ChatControlDeps } from '../agent/chatControl.ts';
import type { RunDraft } from '../runs/store.ts';
import { deliverComment, linkReplies, newCommentId, parseAnchor, parseCommentText, parseThreads, settleDeliveries } from './comments.ts';

const session = (over: Partial<SessionView> = {}): SessionView => ({
  id: 's1', provider: 'claude', hostId: null, name: 'Fix login', cwd: '/p', folder: 'p', state: 'idle', need: null, activity: null, rawStatus: '',
  stateSince: 0, startedAt: 0, branch: null, model: null, lastPrompt: null, lastAnswer: null, subagents: [], owner: 'here', ownerNote: null, host: null, ...over,
});

/** Main's side of the chats, faked: what was sent, and what was queued. */
function control(card: SessionView, turn = { runsHere: true, steers: true }) {
  const sent: { id: string; text: string; images: ImageRef[] }[] = [];
  const queued: QueuedRun[] = [];
  const deps: ChatControlDeps = {
    session: (id) => (id === card.id ? card : undefined),
    turn: async () => turn,
    interrupt: async () => {},
    send: async (id, text, images) => { sent.push({ id, text, images }); },
    note: () => {},
    attachments: async (paths) => paths.map((p) => ({ name: p.split('/').pop()!, path: p, mime: null })),
    runs: {
      views: () => [],
      maxRunning: () => ({}),
      apply: () => null,
      queue: (draft: RunDraft) => {
        const run = { id: `run-${queued.length + 1}`, mode: 'all', handOff: false, createdAt: 1, state: 'waiting', ...draft } as QueuedRun;
        queued.push(run);
        return run;
      },
      messages: (id) => queued.filter((r) => r.target.kind === 'session' && r.target.id === id),
    },
    settled: async () => card,
  };
  return { deps, sent, queued };
}

describe('routing a comment', () => {
  test('an idle session gets it now, as a new turn', async () => {
    const c = control(session());
    const r = await deliverComment(c.deps, 's1', 'Comment on your plan');
    expect(r.delivery).toEqual({ state: 'sent' });
    expect(c.sent).toEqual([{ id: 's1', text: 'Comment on your plan', images: [] }]);
    expect(c.queued).toEqual([]);
  });

  test('a session running a turn here takes it into that turn (Claude, Codex)', async () => {
    const c = control(session({ state: 'working' }));
    const r = await deliverComment(c.deps, 's1', 'steer');
    expect(r.delivery).toEqual({ state: 'steered' });
    expect(r.note).toMatch(/running turn/);
    expect(c.sent).toHaveLength(1);
    expect(c.queued).toEqual([]);
  });

  test('a provider that cannot take a message mid-turn has it queued in its own queue, as the owner', async () => {
    const c = control(session({ state: 'working', provider: 'acp' }), { runsHere: true, steers: false });
    const r = await deliverComment(c.deps, 's1', 'steer');
    expect(r.delivery).toEqual({ state: 'queued', run: 'run-1' });
    expect(r.note).toMatch(/^Queued/);
    expect(c.sent).toEqual([]);
    expect(c.queued).toEqual([expect.objectContaining({ by: 'owner', message: true, prompt: 'steer', target: { kind: 'session', id: 's1' } })]);
  });

  test('a turn another app runs, and a session waiting on its owner, queue too', async () => {
    const elsewhere = control(session({ state: 'working', owner: 'elsewhere' }), { runsHere: false, steers: true });
    expect((await deliverComment(elsewhere.deps, 's1', 'x')).delivery.state).toBe('queued');
    // Watched here while the other app runs it: still not this app's turn to steer.
    const watched = control(session({ state: 'working', owner: 'elsewhere' }), { runsHere: true, steers: true });
    const r = await deliverComment(watched.deps, 's1', 'x');
    expect(r.delivery.state).toBe('queued');
    expect(r.note).toBe('Queued (it is open in another app): it goes out by itself once the session is free.');
    expect(watched.sent).toEqual([]);
    const asking = control(session({ state: 'needs_you', need: 'permission' }));
    expect((await deliverComment(asking.deps, 's1', 'x')).delivery.state).toBe('queued');
    expect(asking.sent).toEqual([]);
  });

  test('a send that fails is kept on the thread, not thrown', async () => {
    const c = control(session());
    c.deps.send = async () => { throw new Error('Signed out'); };
    const r = await deliverComment(c.deps, 's1', 'x');
    expect(r.delivery).toEqual({ state: 'failed', error: 'Signed out' });
    expect(r.note).toBe('Not sent: Signed out');
  });

  test('a cropped region goes along as an attachment', async () => {
    const c = control(session({ state: 'working', owner: 'elsewhere' }), { runsHere: false, steers: true });
    await deliverComment(c.deps, 's1', 'x', ['/data/artifacts/s1/.canvas/crops/c-abc123.png']);
    expect(c.queued[0]!.attachments).toEqual([{ name: 'c-abc123.png', path: '/data/artifacts/s1/.canvas/crops/c-abc123.png', mime: null }]);
  });
});

const thread = (id: string, anchor: CommentAnchor, over: Partial<CommentThread> = {}): CommentThread =>
  ({ id, anchor, resolved: false, createdAt: 1, messages: [{ id: `m-${id}`, by: 'owner', text: 'why?', at: 1 }], ...over });
const plan: CommentAnchor = { kind: 'text', where: 'plan', quote: 'Add the cache' };

describe('queued comments settle', () => {
  const queued = thread('c-aaaaaa', plan, { messages: [{ id: 'm1', by: 'owner', text: 'why?', at: 1000, delivery: { state: 'queued', run: 'r1' } }] });
  const view = (status: RunView['status']): RunView => ({ id: 'r1', status } as RunView);

  test('still waiting: unchanged (the same list back)', () => {
    const list = [queued];
    expect(settleDeliveries(list, [view('queued')], 9000)).toBe(list);
  });
  test('its run went out: sent', () => {
    expect(settleDeliveries([queued], [view('started')], 9000)[0]!.messages[0]!.delivery).toEqual({ state: 'sent' });
  });
  test('its run is gone (the owner took it back): cancelled, but not in the moment after it was queued', () => {
    expect(settleDeliveries([queued], [], 9000)[0]!.messages[0]!.delivery).toEqual({ state: 'cancelled' });
    const list = [queued];
    expect(settleDeliveries(list, [], 1500)).toBe(list);
  });
});

describe('linking the session\'s reply to its thread', () => {
  const a = thread('c-aaaaaa', plan);
  const b = thread('c-bbbbbb', { kind: 'diff', file: 'a.ts', lines: [{ sign: '+', no: 3, text: 'x' }] });
  const user = (id: string, text: string): ChatItem => ({ kind: 'user', id, at: 10, text, images: [] });
  const says = (id: string, text: string, over: Partial<Extract<ChatItem, { kind: 'assistant' }>> = {}): ChatItem => ({ kind: 'assistant', id, at: 20, text, streaming: false, ...over });

  test('an answer that names the comment id belongs to that thread, wherever it comes', () => {
    const out = linkReplies([a, b], [user('u1', steeringMessage(a, 'why?')), user('u2', steeringMessage(b, 'rename')), says('x1', 'On c-bbbbbb: renamed.'), says('x2', 'And c-aaaaaa: the cache avoids a second read.')]);
    expect(out[0]!.messages.at(-1)).toMatchObject({ by: 'session', item: 'x2', text: expect.stringContaining('cache avoids') });
    expect(out[1]!.messages.at(-1)).toMatchObject({ by: 'session', item: 'x1' });
  });

  test('the first answer after the only comment waiting is its reply, even unnamed', () => {
    const out = linkReplies([a], [user('u1', steeringMessage(a, 'why?')), says('x0', 'thinking…', { commentary: true }), says('x1', 'Because the reader is slow.'), says('x2', 'Later, unrelated.')]);
    expect(out[0]!.messages.filter((m) => m.by === 'session').map((m) => m.item)).toEqual(['x1']);
  });

  test('with two comments waiting and neither named, nothing is guessed', () => {
    const list = [a, b];
    expect(linkReplies(list, [user('u1', steeringMessage(a, 'why?')), user('u2', steeringMessage(b, 'rename')), says('x1', 'Okay, both done.')])).toBe(list);
  });

  test('linking twice changes nothing more; a reply still streaming is not linked', () => {
    const items = [user('u1', steeringMessage(a, 'why?')), says('x1', 'Because.')];
    const once = linkReplies([a], items);
    expect(linkReplies(once, items)).toBe(once);
    expect(linkReplies([a], [items[0]!, says('x1', 'Beca', { streaming: true })])[0]!.messages).toHaveLength(1);
  });
});

describe('anchors', () => {
  test('a dragged box is a region whatever the corner order, clipped to the image; a click is none', () => {
    expect(regionOf({ x: 0.5, y: 0.6 }, { x: 0.1, y: 0.2 })).toEqual({ x: 0.1, y: 0.2, w: 0.4, h: 0.4 });
    expect(regionOf({ x: -0.2, y: 0.9 }, { x: 0.3, y: 1.4 })).toEqual({ x: 0, y: 0.9, w: 0.3, h: 0.1 });
    expect(regionOf({ x: 0.5, y: 0.5 }, { x: 0.503, y: 0.502 })).toBeNull();
    expect(describeRegion({ x: 0.1, y: 0.2, w: 0.4, h: 0.4 }, { width: 1000, height: 500 })).toBe(
      'x 10–50%, y 20–60% of the image (from its top-left corner); in pixels (100, 100) to (500, 300) of 1000×500');
  });

  test('a text anchor keeps the quote and its surroundings, and is found again when the text moves', () => {
    const text = '1. Read the reader\n2. Add the cache to the reader\n3. Add the cache to the writer';
    const first = textAnchor('plan', text, 'Add the cache')!;
    expect(first).toMatchObject({ kind: 'text', where: 'plan', quote: 'Add the cache', after: 'to the reader 3. Add the cache to the w' });
    const second: CommentAnchor = { kind: 'text', where: 'plan', quote: 'Add the cache', before: '3.', after: 'to the writer' };
    const moved = `0. New first step\n${text}`;
    expect(findQuote(moved, first)).toBe(moved.replace(/\s+/g, ' ').indexOf('Add the cache'));
    expect(findQuote(moved, second)).toBe(moved.replace(/\s+/g, ' ').lastIndexOf('Add the cache'));
    // A selection across a line break still matches: whitespace is not part of the anchor.
    expect(findQuote('Add the\n   cache', { quote: 'Add the cache' })).toBe(0);
    expect(findQuote('Something else entirely', first)).toBe(-1);
    expect(textAnchor('plan', text, '   ')).toBeNull();
  });

  const diff = '@@ -1,3 +1,4 @@\n a\n-b\n+B\n+c\n d\n@@ -10,2 +11,2 @@\n x\n-b\n+B\n';
  test("a diff's lines are numbered as the page shows them", () => {
    expect(diffQuotes(diff)).toEqual([
      null, { sign: ' ', no: 1, text: 'a' }, { sign: '-', no: 2, text: 'b' }, { sign: '+', no: 2, text: 'B' }, { sign: '+', no: 3, text: 'c' }, { sign: ' ', no: 4, text: 'd' },
      null, { sign: ' ', no: 11, text: 'x' }, { sign: '-', no: 11, text: 'b' }, { sign: '+', no: 12, text: 'B' },
    ]);
  });

  test('commented lines are found again by their text, the nearest number winning; gone lines are outdated', () => {
    const second: DiffQuote[] = [{ sign: '-', no: 11, text: 'b' }, { sign: '+', no: 12, text: 'B' }];
    expect(findDiffLines(diff, second)).toBe(8);
    expect(findDiffLines(diff, [{ sign: '-', no: 2, text: 'b' }, { sign: '+', no: 2, text: 'B' }])).toBe(2);
    // An earlier edit added to the file's diff: the same lines, further down.
    expect(findDiffLines(`@@ -1 +1 @@\n-q\n+Q\n${diff}`, second)).toBe(11);
    expect(findDiffLines(diff, [{ sign: '+', no: 5, text: 'gone' }])).toBe(-1);
    expect(lineRange(second)).toBe('lines 11–12');
    expect(lineRange([second[0]!])).toBe('line 11');
  });

  test('the message quotes its anchor and carries the comment id', () => {
    const t = { id: 'c-ab12cd', anchor: plan };
    const msg = steeringMessage(t, '  Why a cache?  ');
    expect(msg).toContain('Comment on your plan, on this part:\n\n> Add the cache\n\nWhy a cache?');
    expect(commentIdsIn(msg)).toEqual(['c-ab12cd']);
    const onDiff = steeringMessage({ id: 'c-ab12cd', anchor: { kind: 'diff', file: 'src/a.ts', lines: [{ sign: '-', no: 2, text: 'b' }, { sign: '+', no: 2, text: 'B' }] } }, 'Keep it lower case');
    expect(onDiff).toContain('Comment on your change to src/a.ts, line 2:\n\n```diff\n-b\n+B\n```\n\nKeep it lower case');
    const onShot = steeringMessage({ id: 'c-ab12cd', anchor: { kind: 'media', media: 'm1', name: 'after.png', region: { x: 0.1, y: 0.2, w: 0.4, h: 0.4 } } }, 'This button is cut off',
      { media: { path: '/data/artifacts/s1/after.png', size: { width: 1000, height: 500 }, cropped: true } });
    expect(onShot).toContain('Comment on the screenshot after.png (/data/artifacts/s1/after.png), on the region x 10–50%, y 20–60%');
    expect(onShot).toContain('that region is attached as an image');
    const onClip = steeringMessage({ id: 'c-ab12cd', anchor: { kind: 'media', media: 'm2', name: 'run.mp4', region: null, time: 72 } }, 'It stutters here');
    expect(onClip).toContain('Comment on the recording run.mp4 at 1:12:');
    expect(steeringMessage(t, 'And the writer?', { followUp: true })).toContain('Following up on comment c-ab12cd (Plan):\n\nAnd the writer?');
    expect(anchorLabel({ kind: 'diff', file: 'src/a.ts', lines: [{ sign: '+', no: 7, text: 'x' }] })).toBe('a.ts · line 7');
  });

  test('what the page sends is checked: only known kinds, quotes within limits, regions inside the image', () => {
    expect(parseAnchor({ kind: 'text', where: 'plan', quote: ' x ', extra: 1 })).toEqual({ kind: 'text', where: 'plan', quote: 'x' });
    expect(() => parseAnchor({ kind: 'text', where: 'chat', quote: 'x' })).toThrow();
    expect(() => parseAnchor({ kind: 'diff', file: 'a.ts', lines: [] })).toThrow();
    expect(() => parseAnchor({ kind: 'diff', file: 'a.ts', lines: [{ sign: '*', no: 1, text: 'x' }] })).toThrow();
    expect(() => parseAnchor({ kind: 'media', media: 'm1', name: 'a.png', region: { x: 0.8, y: 0, w: 0.5, h: 0.1 } })).toThrow();
    expect(parseAnchor({ kind: 'media', media: 'm1', name: 'a.png', region: null })).toEqual({ kind: 'media', media: 'm1', name: 'a.png', region: null });
    expect(() => parseAnchor({ kind: 'html', html: '<script>' })).toThrow();
    expect(() => parseCommentText('   ')).toThrow();
    expect(parseCommentText(' ok ')).toBe('ok');
  });

  test('saved threads read back; a damaged one is dropped alone', () => {
    const good = thread('c-aaaaaa', plan, { resolved: true });
    expect(parseThreads([good, { id: 'nope' }, { ...good, id: 'c-bbbbbb', anchor: { kind: 'x' } }])).toEqual([good]);
    expect(parseThreads('nonsense')).toEqual([]);
  });

  test('comment ids are short, unique and repeatable by a session', () => {
    const id = newCommentId();
    expect(id).toMatch(/^c-[a-z0-9]{6}$/);
    let n = 0;
    const fixed = (len: number) => new Uint8Array(len).fill(n++ < 1 ? 0 : 1);
    expect(newCommentId(new Set(['c-aaaaaa']), fixed)).toBe('c-bbbbbb');
  });

  test('"To look at" opens the walkthrough when there is one, else what exists, never a claim of one', () => {
    expect(lookTab({ ...EMPTY_COUNTS, walkthrough: true, plan: true })).toBe('walkthrough');
    expect(lookTab({ ...EMPTY_COUNTS, plan: true, files: 2 })).toBe('diff');
    expect(lookTab({ ...EMPTY_COUNTS, plan: true })).toBe('plan');
    expect(lookTab(EMPTY_COUNTS)).toBeNull();
    expect(tabsOf({ ...EMPTY_COUNTS, tasks: { done: 1, total: 2 }, walkthrough: true })).toEqual(['tasks', 'walkthrough']);
  });
});
