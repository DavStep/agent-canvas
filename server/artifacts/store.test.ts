import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { ChatItem } from '../../shared/chat.ts';
import { lookTab } from '../../shared/artifacts.ts';
import type { SessionView } from '../../shared/types.ts';
import { writeDemoArtifacts } from './demo.ts';
import { ArtifactStore, changedFiles, sessionKey } from './store.ts';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

let tmp: string;
let root: string;
let elsewhere: string;
beforeEach(async () => {
  tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ac-artifacts-')));
  root = path.join(tmp, 'data', 'artifacts');
  elsewhere = path.join(tmp, 'tmp');
  await fs.mkdir(elsewhere, { recursive: true });
});
afterEach(async () => { await fs.rm(tmp, { recursive: true, force: true }); });

const store = () => new ArtifactStore({ root, home: path.join(tmp, 'home'), imageSize: () => ({ width: 1, height: 1 }) });

let n = 0;
type Tool = Extract<ChatItem, { kind: 'tool' }>;
const tool = (over: Partial<Tool> & Pick<Tool, 'name'>): Tool =>
  ({ kind: 'tool', id: `t${++n}`, at: Date.now(), tool: 'other', target: '', status: 'done', output: null, exitCode: null, diffs: [], ...over });
const says = (text: string): ChatItem => ({ kind: 'assistant', id: `a${++n}`, at: Date.now(), text, streaming: false });
const chat = (items: ChatItem[], cwd = '/p') => ({ items, cwd });
const onCanvas = (id: string): SessionView => ({ id, state: 'idle', stateSince: 1, cwd: '/p', name: id, startedAt: 0 } as SessionView);
const edit = (file: string, unified = '@@ -1 +1 @@\n-a\n+b\n') => tool({ name: 'Edit', tool: 'edit', target: file, diffs: [{ path: file, unified, added: 1, removed: 1 }] });

describe('where artifacts live', () => {
  test("a card's folder is the provider's own session id", () => {
    expect(sessionKey('0b7c1f2e-aaaa-bbbb-cccc-1234567890ab')).toBe('0b7c1f2e-aaaa-bbbb-cccc-1234567890ab');
    expect(sessionKey('codex:019a-thread')).toBe('019a-thread');
    expect(sessionKey('acp:rec_1')).toBe('rec_1');
    // Nothing a session id holds can leave the artifacts folder or take the inbox's name.
    expect(sessionKey('../../etc')).toBe('__.._etc');
    expect(sessionKey('a/b')).toBe('a_b');
    expect(sessionKey('inbox')).toBe('_inbox');
    expect(sessionKey('..')).not.toMatch(/^\./);
  });

  test('a session with nothing leaves no folder behind', async () => {
    const s = store();
    await s.ingestChat('s1', chat([says('Hello.')]));
    await s.flush();
    expect(s.counts()).toEqual({});
    expect(await fs.readdir(root).catch(() => [])).toEqual([]);
  });
});

describe('capture into the store', () => {
  test('plan, tasks and edits are kept, merged as more of the chat is seen, and survive a relaunch', async () => {
    const s = store();
    const first = edit('/p/src/a.ts');
    await s.ingestChat('s1', chat([tool({ name: 'TodoWrite', output: '✓ Read it\n▸ Fixing it' }), first]), { name: 'Fix a' });
    // An older page of the chat, then a newer edit to the same file.
    await s.ingestChat('s1', chat([edit('/p/src/b.ts'), first, edit('/p/src/a.ts', '@@ -9 +9 @@\n-x\n+y\n')]));
    expect(s.counts().s1).toMatchObject({ plan: true, tasks: { done: 1, total: 2 }, files: 2, media: 0, walkthrough: false, open: 0 });
    const got = await s.get('s1');
    expect(got.files.map((f) => [f.path, f.edits, f.added])).toEqual([['src/a.ts', 2, 2], ['src/b.ts', 1, 1]]);
    expect(got.files[0]!.unified).toBe('@@ -1 +1 @@\n-a\n+b\n@@ -9 +9 @@\n-x\n+y\n');
    expect(got.plan).toMatchObject({ source: 'todos' });
    await s.flush();

    const again = store();
    await again.syncSessions([onCanvas('s1')]);
    expect(again.counts().s1).toMatchObject({ plan: true, files: 2, tasks: { done: 1, total: 2 } });
  });

  test('a plan the session wrote out is not replaced by its to-dos', async () => {
    const s = store();
    await s.ingestChat('s1', chat([tool({ name: 'ExitPlanMode', target: 'Fix it', output: '# Fix it\n\n1. a\n2. b' })]));
    await s.ingestChat('s1', chat([tool({ name: 'TodoWrite', output: '○ a\n○ b' })]));
    expect((await s.get('s1')).plan).toMatchObject({ source: 'plan-mode', title: 'Fix it' });
  });

  test('files changed are shown relative to the session folder, other paths whole', () => {
    const files = changedFiles([
      { id: '1', at: 1, path: '/p/src/a.ts', unified: 'x\n', added: 1, removed: 0 },
      { id: '2', at: 2, path: '/other/b.ts', unified: 'y', added: 0, removed: 2 },
    ], '/p');
    expect(files.map((f) => f.path)).toEqual(['src/a.ts', '/other/b.ts']);
    expect(files[1]!.unified).toBe('y\n');
    // Each edit's file header is left out, so a second edit's does not read as changed lines.
    const header = '--- a/src/a.ts\n+++ b/src/a.ts\n';
    const twice = changedFiles([
      { id: '1', at: 1, path: '/p/src/a.ts', unified: `${header}@@ -1 +1 @@\n-a\n+b\n`, added: 1, removed: 1 },
      { id: '2', at: 2, path: '/p/src/a.ts', unified: `diff --git a/src/a.ts b/src/a.ts\n${header}@@ -9 +9 @@\n-x\n+y\n`, added: 1, removed: 1 },
    ], '/p');
    expect(twice[0]!.unified).toBe('@@ -1 +1 @@\n-a\n+b\n@@ -9 +9 @@\n-x\n+y\n');
  });
});

describe('evidence', () => {
  test('a /tmp/verify-* folder a session names is copied in, and survives the folder being cleared', async () => {
    const verify = path.join(elsewhere, 'verify-login');
    await fs.mkdir(path.join(verify, 'clips'), { recursive: true });
    await fs.writeFile(path.join(verify, 'after.png'), PNG);
    await fs.writeFile(path.join(verify, 'clips', 'run.mp4'), 'video');
    await fs.writeFile(path.join(verify, 'notes.txt'), 'not media');
    const s = store();
    await s.ingestChat('s1', chat([tool({ name: 'Bash', tool: 'command', target: `mkdir -p ${verify} && screencapture ${verify}/after.png`, exitCode: 0 })]));
    const got = await s.get('s1');
    expect(got.media.map((m) => [m.name, m.kind]).sort()).toEqual([['after.png', 'image'], ['run.mp4', 'video']]);
    expect(got.media.find((m) => m.name === 'after.png')).toMatchObject({ from: path.join(verify, 'after.png'), width: 1, height: 1 });
    expect(s.counts().s1).toMatchObject({ media: 2, walkthrough: true });

    await fs.rm(verify, { recursive: true });
    const kept = await s.mediaFile('s1', got.media[0]!.id);
    expect(kept!.file.startsWith(path.join(root, 's1', 'captured') + path.sep)).toBe(true);
    expect(await fs.readFile(kept!.file)).toBeTruthy();
    // Asked again with the source gone, the copies are still listed.
    await s.ingestChat('s1', chat([tool({ name: 'Bash', tool: 'command', target: `ls ${verify}`, exitCode: 0 })]));
    expect((await s.get('s1')).media).toHaveLength(2);
  });

  test('an image path named in an answer is attached; a folder that does not say evidence is not swept', async () => {
    const plain = path.join(elsewhere, 'project');
    await fs.mkdir(plain, { recursive: true });
    await fs.writeFile(path.join(plain, 'logo.png'), PNG);
    await fs.writeFile(path.join(plain, 'shot.png'), PNG);
    const s = store();
    await s.ingestChat('s1', chat([
      tool({ name: 'Bash', tool: 'command', target: `ls ${plain}`, exitCode: 0 }),
      says(`The result is saved at ${plain}/shot.png.`),
    ]));
    expect((await s.get('s1')).media.map((m) => m.name)).toEqual(['shot.png']);
  });

  test('a file older than the session is not its work; one in the attachments folder is the owner\'s', async () => {
    const old = path.join(elsewhere, 'verify-old', 'before.png');
    await fs.mkdir(path.dirname(old), { recursive: true });
    await fs.writeFile(old, PNG);
    const past = new Date(Date.now() - 3600_000);
    await fs.utimes(old, past, past);
    const attached = path.join(tmp, 'home', '.agent-canvas', 'attachments', 'x', 'pasted.png');
    await fs.mkdir(path.dirname(attached), { recursive: true });
    await fs.writeFile(attached, PNG);
    const s = store();
    await s.ingestChat('s1', chat([says(`See ${old} and ${attached}.`)]), { startedAt: Date.now() - 60_000 });
    expect((await s.get('s1')).media).toEqual([]);
  });

  test('a screenshot a tool returned inline is written out once', async () => {
    const s = store();
    const shot = tool({ name: 'mcp__browser__screenshot', tool: 'mcp', media: [{ kind: 'image', src: `data:image/png;base64,${PNG.toString('base64')}` }] });
    await s.ingestChat('s1', chat([shot]));
    await s.ingestChat('s1', chat([shot]));
    const got = await s.get('s1');
    expect(got.media).toHaveLength(1);
    expect(got.media[0]).toMatchObject({ kind: 'image', name: 'Screenshot 1.png', from: 'saved', itemId: shot.id, sourceSlot: 0 });
  });

  test("what a session saves in its own folder shows with no mention at all, and its walkthrough.json is its walkthrough", async () => {
    const s = store();
    const dir = s.dirOf('codex:thread-9');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'after.png'), PNG);
    await fs.writeFile(path.join(dir, 'before.png'), PNG);
    await fs.writeFile(path.join(dir, 'walkthrough.json'), JSON.stringify({
      title: 'Login fixed', version: '0.2.31',
      checks: [{ label: 'npm test', status: 'pass', detail: '12 passed' }, { label: 'Safari', status: 'fail' }],
      media: [{ file: 'before.png', caption: 'Before', check: 'Safari' }, { file: 'missing.png' }],
    }));
    const got = await s.get('codex:thread-9');
    expect(got.dir).toBe(path.join(root, 'thread-9'));
    expect(got.walkthrough).toMatchObject({ title: 'Login fixed', version: '0.2.31', source: 'manifest', checks: [{ label: 'npm test', status: 'pass', detail: '12 passed' }, { label: 'Safari', status: 'fail' }] });
    // The manifest's order first, then what else was saved; a file it names that is not there is left out.
    expect(got.walkthrough!.media.map((id) => got.media.find((m) => m.id === id)!.name)).toEqual(['before.png', 'after.png']);
    expect(got.media.find(m => m.name === 'before.png')).toMatchObject({ caption: 'Before', check: 'Safari', listed: true, compact: true });
    expect(got.media.find(m => m.name === 'after.png')?.listed).toBe(false);

    // The snapshot alone finds a folder a session filled, without its chat ever being opened.
    const fresh = store();
    await fresh.syncSessions([{ id: 'codex:thread-9', state: 'idle', stateSince: 1, cwd: '/p', name: 'Login', startedAt: 0 } as SessionView]);
    expect(fresh.counts()['codex:thread-9']).toMatchObject({ media: 2, walkthrough: true });
  });

  test('a walkthrough.json in a named evidence folder is adopted, with its media', async () => {
    const verify = path.join(elsewhere, 'verify-run');
    await fs.mkdir(verify, { recursive: true });
    await fs.writeFile(path.join(verify, 'home.png'), PNG);
    await fs.writeFile(path.join(verify, 'walkthrough.json'), JSON.stringify({ title: 'Home page', media: [{ file: 'home.png', caption: 'Home' }] }));
    const s = store();
    await s.ingestChat('s1', chat([says(`Evidence is in ${verify}.`)]));
    await fs.rm(verify, { recursive: true });
    const got = await s.get('s1');
    expect(got.walkthrough).toMatchObject({ title: 'Home page', source: 'manifest' });
    expect(got.media).toEqual([expect.objectContaining({ name: 'home.png', caption: 'Home' })]);
  });

  test('a broken walkthrough.json says so and falls back to what was captured', async () => {
    const s = store();
    const dir = s.dirOf('s1');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'a.png'), PNG);
    await fs.writeFile(path.join(dir, 'walkthrough.json'), '{"title": ');
    const got = await s.get('s1', { name: 'Fix a' });
    expect(got.walkthrough).toMatchObject({ source: 'captured', title: 'Fix a', issues: expect.stringContaining('not JSON') });
  });

  test('no evidence and no checks: no walkthrough is claimed, and "To look at" opens what exists', async () => {
    const s = store();
    await s.ingestChat('s1', chat([edit('/p/a.ts'), says('Done. Preview at http://localhost:5173.')]));
    const got = await s.get('s1');
    expect(got.walkthrough).toBeNull();
    expect(s.counts().s1).toMatchObject({ walkthrough: false, files: 1 });
    expect(lookTab(s.counts().s1)).toBe('diff');
  });

  test('the checks a session ran make a captured walkthrough, with its final answer as the summary', async () => {
    const s = store();
    await s.ingestChat('s1', chat([tool({ name: 'Bash', tool: 'command', target: 'npm test', exitCode: 0, output: 'Tests  42 passed (42)' }), says('All green. Installed 0.2.31.')]), { name: 'Fix a' });
    expect((await s.get('s1')).walkthrough).toMatchObject({ source: 'captured', title: 'Fix a', version: '0.2.31', summary: 'All green. Installed 0.2.31.', checks: [{ label: 'npm test', status: 'pass', detail: '42 passed' }] });
  });

  test('what the transcript reader saw a turn make to look at is kept from the snapshot', async () => {
    const shot = path.join(elsewhere, 'anything', 'out.png');
    await fs.mkdir(path.dirname(shot), { recursive: true });
    await fs.writeFile(shot, PNG);
    const s = store();
    const view = { id: 's1', state: 'needs_you', need: 'reply', stateSince: 5, cwd: '/p', name: 'Shots', startedAt: 0, look: [{ kind: 'image', path: shot }, { kind: 'preview', url: 'http://localhost:1' }] } as SessionView;
    await s.syncSessions([view]);
    expect(s.counts().s1).toMatchObject({ media: 1, walkthrough: true });
    // The same snapshot again does nothing (no rev bump).
    const rev = s.counts().s1!.rev;
    await s.syncSessions([view]);
    expect(s.counts().s1!.rev).toBe(rev);
  });
});

describe('memory', () => {
  test("only the sessions in use are held whole; every other card keeps its counts and nothing else", async () => {
    const s = store();
    const big = `@@ -1 +1 @@\n-a\n+${'x'.repeat(200_000)}\n`;
    for (let i = 0; i < 12; i++) await s.ingestChat(`s${i}`, chat([edit(`/p/f${i}.ts`, big)]));
    await s.flush();
    expect(Object.keys(s.counts())).toHaveLength(12);
    expect(s.loaded()).toBeLessThanOrEqual(3);
    // What was let go of was written first: it reads back whole, and its count of changes never goes backwards.
    const rev = s.counts().s0!.rev;
    const got = await s.get('s0');
    expect(got.files[0]!.unified).toHaveLength(big.length);
    expect(got.rev).toBeGreaterThanOrEqual(rev);
    expect(s.loaded()).toBeLessThanOrEqual(3);
  });

  test('a new run reads a session only when it is on the canvas', async () => {
    const s = store();
    await s.ingestChat('s1', chat([edit('/p/a.ts')]));
    await s.ingestChat('gone', chat([edit('/p/b.ts')]));
    await s.flush();
    const again = store();
    await again.load();
    expect(again.counts()).toEqual({});
    await again.syncSessions([onCanvas('s1')]);
    expect(Object.keys(again.counts())).toEqual(['s1']);
  });
});

describe('comments', () => {
  const draft = (s: ArtifactStore, file: string, text: string) => s.addComment('s1', text, {
    anchor: { kind: 'diff', file, lines: [{ sign: '+', no: 1, text: file }] }, draft: true,
  });
  test('drafts survive reopening, can be edited or removed, and send once in review order', async () => {
    const first = store();
    const a = await draft(first, 'a.ts', 'First draft');
    const b = await draft(first, 'b.ts', 'Second note');
    const c = await draft(first, 'c.ts', 'Discard me');
    expect(first.counts().s1).toMatchObject({ open: 0, hasDiffComments: true });
    await first.flush();

    const s = store();
    await s.editReviewDraft('s1', c.thread.id, null);
    await s.editReviewDraft('s1', a.thread.id, 'Edited note');
    const entries = [a, b].map(({ thread, message }) => ({ id: thread.id, text: message.text }));
    const deliver = vi.fn(async () => ({ delivery: { state: 'queued' as const, run: 'r1' }, note: 'Queued' }));
    await expect(s.sendReview('s1', entries, deliver)).rejects.toThrow(/changed/);
    expect(deliver).not.toHaveBeenCalled();
    entries[0]!.text = 'Edited note';
    const results = await Promise.allSettled([s.sendReview('s1', entries, deliver), s.sendReview('s1', entries, deliver)]);
    expect(results.map(r => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(deliver).toHaveBeenCalledWith(expect.stringMatching(/a\.ts[\s\S]*Edited note[\s\S]*b\.ts[\s\S]*Second note/));
    const threads = await s.comments('s1');
    expect(threads.map(t => t.messages[0]!.delivery)).toEqual(entries.map(() => ({ state: 'queued', run: 'r1' })));
    await s.syncSessions([], [{ id: 'r1', status: 'started' } as never]);
    await s.ingestChat('s1', chat([says(`Handled ${b.thread.id}.`)]));
    expect((await s.comments('s1')).map(t => t.messages.length)).toEqual([1, 2]);
    expect(await s.comments('other')).toEqual([]);
    await s.flush();
  });

  test('a lost acknowledgment cannot resend a review after restart and a matching chat message confirms delivery', async () => {
    const s = store();
    const { thread, message } = await draft(s, 'a.ts', 'Fix this');
    const entries = [{ id: thread.id, text: message.text }];
    let prompt = '';
    await expect(s.sendReview('s1', entries, async body => {
      prompt = body;
      throw new Error('Lost acknowledgment');
    })).rejects.toThrow('Lost acknowledgment');
    await s.flush();
    const again = store();
    const send = vi.fn();
    await expect(again.sendReview('s1', entries, send)).rejects.toThrow(/changed/);
    expect(send).not.toHaveBeenCalled();
    expect((await again.comments('s1'))[0]!.messages[0]!.delivery?.state).toBe('unconfirmed');
    await again.ingestChat('s1', chat([{ id: 'user-review', at: Date.now(), kind: 'user', text: prompt, images: [] }]));
    expect((await again.comments('s1'))[0]!.messages[0]!.delivery?.state).toBe('sent');
    await again.flush();
  });

  test('threads keep their anchor, how they went and whether they are resolved, across a relaunch', async () => {
    const s = store();
    const { thread, message } = await s.addComment('s1', 'Why a cache?', { anchor: { kind: 'text', where: 'plan', quote: 'Add the cache' } });
    await s.setDelivery('s1', thread.id, message.id, { state: 'queued', run: 'r1' });
    const second = await s.addComment('s1', 'Rename it', { anchor: { kind: 'diff', file: 'a.ts', lines: [{ sign: '+', no: 3, text: 'x' }] } });
    await s.setResolved('s1', second.thread.id, true);
    expect(s.counts().s1).toMatchObject({ open: 1 });

    const again = store();
    await again.syncSessions([onCanvas('s1')]);
    expect(again.counts().s1).toMatchObject({ open: 1 });
    const threads = await again.comments('s1');
    expect(threads.map((t) => [t.anchor.kind, t.resolved])).toEqual([['text', false], ['diff', true]]);
    expect(threads[0]!.messages[0]).toMatchObject({ by: 'owner', text: 'Why a cache?', delivery: { state: 'queued', run: 'r1' } });
  });

  test('a follow-up joins its thread and reopens it; a removed thread is gone', async () => {
    const s = store();
    const { thread } = await s.addComment('s1', 'Why?', { anchor: { kind: 'text', where: 'plan', quote: 'x' } });
    await s.setResolved('s1', thread.id, true);
    const more = await s.addComment('s1', 'Still unclear', { thread: thread.id });
    expect(more.followUp).toBe(true);
    expect(more.thread).toMatchObject({ resolved: false });
    expect(more.thread.messages.map((m) => m.text)).toEqual(['Why?', 'Still unclear']);
    await expect(s.addComment('s1', 'x', { thread: 'c-zzzzzz' })).rejects.toThrow(/gone/);
    expect(await s.removeThread('s1', thread.id)).toEqual([]);
  });

  test("the session's reply is linked when its chat is read, and a queued comment settles with the run queue", async () => {
    const s = store();
    const { thread, message } = await s.addComment('s1', 'Why?', { anchor: { kind: 'text', where: 'plan', quote: 'x' } });
    await s.setDelivery('s1', thread.id, message.id, { state: 'queued', run: 'r1' });
    await s.syncSessions([], [{ id: 'r1', status: 'started' } as never]);
    expect((await s.comments('s1'))[0]!.messages[0]!.delivery).toEqual({ state: 'sent' });
    await s.ingestChat('s1', chat([
      { kind: 'user', id: 'u1', at: Date.now() + 1, text: `Comment on your plan… (Comment ${thread.id}.)`, images: [] },
      { kind: 'assistant', id: 'a1', at: Date.now() + 2, text: `Re ${thread.id}: because it is slow.`, streaming: false },
    ]));
    expect((await s.comments('s1'))[0]!.messages.at(-1)).toMatchObject({ by: 'session', item: 'a1' });
  });
});

describe('the demo', () => {
  test("its stand-ins read back as a session's own artifacts would", async () => {
    await writeDemoArtifacts(root, { 'canvas-after.png': PNG, 'purchase-sheet.png': PNG });
    const s = store();
    await s.syncSessions([onCanvas('demo-purchases'), onCanvas('demo-reconnect'), onCanvas('demo-dbviz')].map((v) => ({ ...v, cwd: '/Users/demo/Documents/garden-sim' })));
    expect(s.counts()['demo-purchases']).toMatchObject({ plan: true, tasks: { done: 5, total: 5 }, files: 3, media: 2, walkthrough: true });
    expect(s.counts()['demo-reconnect']).toMatchObject({ plan: true, tasks: { done: 1, total: 3 }, files: 1, media: 0, walkthrough: false });
    expect(s.counts()['demo-dbviz']).toMatchObject({ plan: true, tasks: { done: 1, total: 3 }, files: 0, walkthrough: false });
    const got = await s.get('demo-purchases');
    expect(got.walkthrough).toMatchObject({ title: 'Purchases work in production', version: '1.8.2', source: 'manifest' });
    expect(got.media.map((m) => m.caption)).toEqual(['The shop after the fix', 'The purchase sheet with live prices']);
    expect(got.files.map((f) => f.path)).toEqual(['src/purchases/products.ts', 'src/purchases/store.ts', 'src/purchases/products.test.ts']);
  });
});

test('keeps the originating items across a later turn, a rewritten manifest and a relaunch', async () => {
  const s = store();
  const folder = path.join(root, 's');
  await fs.mkdir(folder, { recursive: true });
  const file = path.join(folder, 'first.png');
  await fs.writeFile(file, PNG);
  const answer = says(`![First](${file})`);
  const run = tool({ name: 'shell', tool: 'command', target: 'npm test' });
  await s.ingestChat('s', chat([run, answer]));
  await s.ingestChat('s', chat([says('Another task is finished.')]));
  await fs.writeFile(path.join(folder, 'walkthrough.json'), JSON.stringify({
    title: 'First review', itemId: answer.id, media: [{file:'first.png',caption:'First comparison'}],
  }));
  await s.get('s');
  await s.flush();
  const again = store();
  const reloaded = await again.get('s');
  expect(reloaded.media[0]).toMatchObject({ itemId: answer.id, file:'first.png', caption:'First comparison' });
  expect(reloaded.checkRuns).toContainEqual({ itemId:run.id, status:'pass', label:'npm test' });
  expect(reloaded.walkthrough?.itemId).toBe(answer.id);
  await fs.writeFile(path.join(folder, 'walkthrough.json'), JSON.stringify({ title: 'Second review', itemId: 'turn-two', checks: [{ label: 'Diff', status: 'pass' }] }));
  const replaced = await again.get('s');
  expect(replaced.previousReports).toContainEqual(expect.objectContaining({ title: 'First review', itemId: answer.id }));
  expect(replaced.media[0]).toMatchObject({ itemId: answer.id, caption: 'First comparison' });
  await again.flush();
});
