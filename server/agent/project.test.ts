import { screenshot } from '../../fixtures/screenshot.ts';
import { markBrief } from '../../shared/brief.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { session } from '../../web/src/testSession.ts';
import { projectProfile, ProjectHandoffs } from './project.ts';
import { AttachmentStore } from './taskAttachments.ts';
import type { CanvasApi } from './tools.ts';
/** What a worker's chat receives from the orchestrator: the brief with its sender note (shared/brief.ts). */
const fromOrchestrator = (text: string, title?: string) => markBrief(text, { from: 'orchestrator', ...(title ? { title } : {}) });

const PNG = screenshot(2, 2);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-project-'));
const store = new AttachmentStore(path.join(tmp, 'attachments'));

function setup() {
  const roots = ['/work/a', '/linked/a'];
  const actions = {
    folders: async () => roots,
    sessions: () => [
      session({ id: 'manual', cwd: roots[1]!, lastPrompt: 'Update the parser' }),
      session({ id: 'other', cwd: '/different/a' }),
      session({ id: 'self', cwd: roots[0]! }),
      session({ id: 'busy', state: 'working' }),
      session({ id: 'blocked', state: 'needs_you', need: 'permission' }),
      session({ id: 'foreign', owner: 'elsewhere' }),
    ],
    isOrchestrator: (id: string) => id === 'self',
    options: vi.fn(), create: vi.fn().mockResolvedValue('new'), send: vi.fn(), rename: vi.fn(), delegated: vi.fn(),
    attachments: (paths: string[]) => store.keep(paths),
  };
  const profile = projectProfile({ connection: 'claude-api', folder: roots[0]! }, actions);
  const call = (name: string, args = {}) => profile.tools.find(t => t.name === name)!.handler({} as CanvasApi, args);
  return { actions, call };
}

describe('project orchestration', () => {
  it('takes a presentation kind when creating or reassigning a worker', async () => {
    const { call, actions } = setup();
    await call('create_chat', { provider: 'codex', title: 'Candidate', prompt: 'Build', kind: 'infra' });
    expect(actions.create).toHaveBeenCalledWith(expect.anything(), 'Candidate', 'infra');
    await call('continue_chat', { id: 'manual', prompt: 'Implement the picker', kind: 'task' });
    expect(actions.send).toHaveBeenCalledWith('manual', fromOrchestrator('Implement the picker'), [], 'task');
  });

  it('includes manual chats in linked checkouts and excludes other projects and orchestrators', async () => {
    const { call } = setup();
    const list = JSON.parse((await call('project_chats')).text);
    expect(list.map((s: { id: string }) => s.id)).toEqual(['manual', 'busy', 'blocked', 'foreign']);
    expect(list[0]).toMatchObject({ lastPrompt: 'Update the parser', cwd: '/linked/a' });
  });

  it('reuses and names available chats and refuses busy, foreign and out-of-project targets', async () => {
    const { call, actions } = setup();
    for (const id of ['busy', 'blocked', 'foreign', 'other', 'self']) {
      expect((await call('continue_chat', { id, prompt: 'Review parser coverage' })).isError).toBe(true);
    }
    expect(actions.send).not.toHaveBeenCalled();
    await call('continue_chat', { id: 'manual', prompt: 'Review parser coverage' });
    expect(actions.send).toHaveBeenCalledWith('manual', fromOrchestrator('Review parser coverage'), []);
    await call('name_chat', { id: 'manual', title: 'Parser review' });
    expect((await call('name_chat', { id: 'other', title: 'Wrong project' })).isError).toBe(true);
    expect(actions.rename.mock.calls).toEqual([['manual', 'Parser review']]);
  });

  it('reports a handoff only once work was actually assigned', async () => {
    const { call, actions } = setup();
    await call('project_chats');
    await call('continue_chat', { id: 'busy', prompt: 'Review parser coverage' });
    await call('name_chat', { id: 'manual', title: 'Parser review' });
    expect(actions.delegated).not.toHaveBeenCalled();
    await call('continue_chat', { id: 'manual', prompt: 'Review parser coverage' });
    expect(actions.delegated).toHaveBeenLastCalledWith('/work/a', undefined);
    await call('create_chat', { provider: 'codex', title: 'Docs', prompt: 'Write the docs' });
    expect(actions.delegated).toHaveBeenCalledTimes(2);
  });

  it('opens a brief with the summary the orchestrator gives, marked as its brief for the worker chat', async () => {
    const { call, actions } = setup();
    await call('create_chat', { provider: 'codex', title: 'Zoning', summary: 'Sub-folders join their project zone. Done when knowledge/ stays in hold-the-wall.', prompt: '## Details\n\n- Zoning' });
    expect(actions.create.mock.calls[0]![0].text).toBe(fromOrchestrator('Summary: Sub-folders join their project zone. Done when knowledge/ stays in hold-the-wall.\n\n## Details\n\n- Zoning', 'Zoning'));
    await call('continue_chat', { id: 'manual', summary: 'Also the footer.', prompt: 'Same fix for the footer.' });
    expect(actions.send).toHaveBeenLastCalledWith('manual', fromOrchestrator('Summary: Also the footer.\n\nSame fix for the footer.'), []);
  });

  it('passes a chosen model and effort to a named worker in the requested checkout', async () => {
    const { call, actions } = setup();
    const args = { provider: 'codex', title: 'Parser review', prompt: 'Review the parser', model: 'example', effort: 'high' };
    expect((await call('create_chat', { ...args, folder: '/different/a' })).isError).toBe(true);
    await call('create_chat', { ...args, folder: '/linked/a' });
    expect(actions.create.mock.calls).toEqual([[{ cwd: '/linked/a', provider: 'codex', text: fromOrchestrator(args.prompt, args.title),
      model: 'example', effort: 'high', mode: null, images: [] }, args.title]]);
  });

  it('forwards attachments to the worker it creates: images as images, files as file mentions', async () => {
    const { call, actions } = setup();
    const [shot, notes] = await store.keep([path.join(tmp, 'shot.png'), path.join(tmp, 'notes.md')].map((p, i) => {
      fs.writeFileSync(p, i === 0 ? PNG : '# Notes');
      return p;
    }));
    const image = { mime: 'image/png', dataUrl: `data:image/png;base64,${PNG.toString('base64')}` };
    const args = { title: 'Header fix', prompt: 'Fix the header', attachments: [shot!.path, notes!.path] };
    await call('create_chat', { ...args, provider: 'claude' });
    expect(actions.create.mock.calls[0]![0]).toMatchObject({ provider: 'claude', text: `@"${notes!.path}"\n\n${fromOrchestrator('Fix the header', 'Header fix')}`, images: [image] });
    await call('create_chat', { ...args, provider: 'codex' });
    expect(actions.create.mock.calls[1]![0].text).toContain(`## notes.md: ${notes!.path}`);
    expect(actions.create.mock.calls[1]![0].images).toEqual([image]);
    // Kept copies are used as they are, not copied again.
    expect(fs.readdirSync(store.root)).toHaveLength(1);
  });

  it('forwards attachments when it continues a worker, and refuses a missing one before sending', async () => {
    const { call, actions } = setup();
    const [shot] = await store.keep([path.join(tmp, 'again.png')].map(p => { fs.writeFileSync(p, PNG); return p; }));
    await call('continue_chat', { id: 'manual', prompt: 'And the footer', attachments: [shot!.path] });
    expect(actions.send).toHaveBeenCalledWith('manual', fromOrchestrator('And the footer'), [{ mime: 'image/png', dataUrl: `data:image/png;base64,${PNG.toString('base64')}` }]);
    const r = await call('continue_chat', { id: 'manual', prompt: 'More', attachments: ['/gone/1.png'] });
    expect(r).toMatchObject({ isError: true, text: expect.stringContaining('The attachment /gone/1.png does not exist') });
    expect(actions.send).toHaveBeenCalledTimes(1);
  });

  it('tells the orchestrator to hand attachments on', () => {
    const { prompt } = projectProfile({ connection: 'claude-api', folder: '/work/a' }, {} as never);
    expect(prompt).toMatch(/attachments.*create_chat or continue_chat/);
  });

  it('coalesces concurrent copies of a worker assignment across profile rebuilds', async () => {
    const { actions } = setup();
    const role = { connection: 'claude-api' as const, folder: '/work/a' };
    const create = () => projectProfile(role, actions).tools.find(t => t.name === 'create_chat')!
      .handler({} as CanvasApi, { provider: 'codex', title: 'Parser', prompt: 'Fix and verify the parser' });
    const results = await Promise.all([create(), create()]);
    expect(results[1]).toEqual(results[0]);
    expect(results[0]?.isError).toBe(false);
    expect(actions.create).toHaveBeenCalledTimes(1);
  });

  it('serializes same-project handoffs and recovers from a failure while other projects proceed', async () => {
    const handoffs = new ProjectHandoffs();
    const events: string[] = [];
    let release!: () => void;
    const wait = new Promise<void>(resolve => { release = resolve; });
    const first = handoffs.dispatch('a', async () => { events.push('first'); await wait; throw new Error('failed'); });
    const next = handoffs.dispatch('a', async () => { events.push('second'); return 'a'; });
    await handoffs.dispatch('b', async () => { events.push('independent'); return 'b'; });
    expect(events).toEqual(['first', 'independent']);
    release();
    await expect(first).rejects.toThrow('failed');
    await expect(next).resolves.toBe('a');
    expect(events.at(-1)).toBe('second');
  });
});

describe('project orchestration: stopping and messaging busy workers', async () => {
  const { RunStore } = await import('../runs/store.ts');
  const { evaluate } = await import('../runs/evaluate.ts');
  type Deps = import('./chatControl.ts').ChatControlDeps;

  async function withControl(withDelivery = false) {
    const follow = vi.fn();
    const roots = ['/work/a'];
    let cards = [
      session({ id: 'idle', cwd: roots[0]! }),
      session({ id: 'busy', cwd: roots[0]!, state: 'working', activity: 'Editing auth.ts' }),
      session({ id: 'asking', cwd: roots[0]!, state: 'needs_you', need: 'question' }),
      session({ id: 'foreign', cwd: roots[0]!, state: 'working', owner: 'elsewhere' }),
      session({ id: 'other', cwd: '/different/a', state: 'working' }),
    ];
    const runStore = await RunStore.load(null);
    const runs = {
      hasPlan: (id: string) => runStore.run(id)?.target.kind === 'new',
      resolvePlan: (id: string) => runStore.resolvePlan(id),
      assignment: (key: string) => runStore.runs().find(r => r.requestKey === key && r.state !== 'started'),
      views: () => evaluate({ runs: runStore.runs(), sessions: cards, maxRunning: {}, now: Date.now() }).views,
      maxRunning: () => runStore.maxRunning(), apply: runStore.apply.bind(runStore), queue: runStore.queue.bind(runStore), messages: (id: string) => runStore.messagesFor(id),
    };
    const sent: [string, string][] = [];
    const notes: [string, string][] = [];
    const control: Deps = {
      session: id => cards.find(c => c.id === id),
      turn: async id => ({ runsHere: cards.find(c => c.id === id)?.owner !== 'elsewhere', steers: true }),
      interrupt: async id => { cards = cards.map(c => (c.id === id ? { ...c, state: 'idle', activity: null } : c)); },
      send: async (id, text) => { sent.push([id, text]); },
      note: (id, text) => { notes.push([id, text]); },
      attachments: (paths: string[]) => store.keep(paths),
      runs,
      settled: async id => cards.find(c => c.id === id),
    };
    const actions = {
      folders: async () => roots, sessions: () => cards, isOrchestrator: () => false, follow,
      ...(withDelivery && { orchestratorId: () => 'origin', deliver: (async (_origin, _worker, text, send) => send(text)) as import('./workerResults.ts').Deliver }),
      options: vi.fn(), create: vi.fn(), send: vi.fn(), rename: vi.fn(), delegated: vi.fn(),
      attachments: (paths: string[]) => store.keep(paths), runs, control,
    };
    const profile = projectProfile({ connection: 'claude-api', folder: roots[0]! }, actions);
    const call = (name: string, args = {}) => profile.tools.find(t => t.name === name)!.handler({} as CanvasApi, args);
    return { profile, actions, call, sent, notes, runStore, follow, cards: () => cards };
  }

  it('sets an orchestrator cap on the primary checkout', async () => {
    const { call, runStore } = await withControl();
    await call('set_max_running', { max: 2 });
    expect(runStore.maxRunning()).toEqual({ 'v1:/work/a': 2 });
  });

  it('a replay reports a failed or cancelled assignment and leaves the queue alone', async () => {
    const { call, runStore } = await withControl();
    const args = { provider: 'codex', title: 'Parser', prompt: 'Fix the parser', after: [] };
    expect((await call('create_chat', args)).isError).toBe(false);
    const id = runStore.runs()[0]!.id;
    await runStore.markFailed(id, 'Worker unavailable');
    expect((await call('create_chat', args)).isError).toBe(true);
    runStore.apply({ type: 'cancelRun', id }, 'owner');
    expect((await call('create_chat', args)).isError).toBe(true);
    expect(runStore.runs()).toHaveLength(0);
  });

  it('lists planned workers by checkout membership, including differently named worktrees', async () => {
    const { actions, call, runStore } = await withControl();
    actions.folders = async () => ['/work/a', '/linked/feature'];
    for (const cwd of ['/different/a', '/linked/feature']) {
      runStore.queue({ target: { kind: 'new', cwd, title: cwd, provider: 'claude', model: null, effort: null, mode: null },
        prompt: 'Wait', after: ['busy'], by: 'owner' });
    }
    const chats = JSON.parse((await call('project_chats')).text) as { name: string; planned?: boolean }[];
    expect(chats.filter(c => c.planned).map(c => c.name)).toEqual(['/linked/feature']);
  });

  it('keeps identical queued assignments and their result destinations separate across project conversations', async () => {
    const { call, actions, runStore } = await withControl(true);
    const secondary = projectProfile({ id: 'alternate', connection: 'codex-login', folder: '/work/a' }, actions);
    const create = secondary.tools.find(t => t.name === 'create_chat')!;
    const args = { title: 'Check', provider: 'claude', model: 'claude-opus-5-5', effort: 'high', prompt: 'Check the index', after: ['busy'] };
    expect((await call('create_chat', args)).isError).toBe(false);
    expect((await create.handler({} as CanvasApi, args)).isError).toBe(false);
    expect((await create.handler({} as CanvasApi, args)).isError).toBe(false);
    expect(runStore.runs().map(run => run.returnTo).sort()).toEqual(['alternate', 'origin']);
    expect(new Set(runStore.runs().map(run => run.requestKey)).size).toBe(2);
  });

  it('carries an explicitly named main action through dispatch without changing worker identity', async () => {
    const { actions, runStore } = await withControl();
    const root = { id: 'turn-1', chat: 'origin', title: 'Go ahead' };
    const profile = projectProfile({ connection: 'claude-api', folder: '/work/a', id: 'origin' }, { ...actions, operation: () => root });
    const call = (name: string, args: Record<string, unknown>) => profile.tools.find(t => t.name === name)!.handler({} as CanvasApi, args);
    const args = { title: 'Livestream', prompt: 'Open the broadcast', provider: 'codex', after: ['busy'] };
    const boardAction = 'Open the community livestream';
    await call('create_chat', { ...args, boardAction });
    await call('create_chat', args);
    await call('continue_chat', { id: 'idle', prompt: 'Begin broadcast', after: ['busy'], boardAction });
    expect(runStore.runs().map(r => r.operation)).toEqual([{ ...root, boardAction }, { ...root, boardAction }]);
  });

  it('counts observed follow-up kinds and carries the result destination through queued sends', async () => {
    const { call, follow, runStore } = await withControl(true);
    await call('project_chats', { id: 'idle' });
    await call('continue_chat', { id: 'idle', prompt: 'Status-looking prose is still a worker send' });
    await call('continue_chat', { id: 'busy', prompt: 'Update', when: 'now' });
    await call('continue_chat', { id: 'idle', prompt: 'Resume the failed check', purpose: 'retry' });
    await call('continue_chat', { id: 'asking', prompt: 'Whenever ready', when: 'now' });
    expect(follow.mock.calls.flat()).toEqual(['status', 'reuse', 'steering', 'retry', 'other']);
    expect(runStore.messagesFor('asking')[0]?.returnTo).toBe('origin');
    await call('create_chat', { title: 'Later', provider: 'codex', prompt: 'Later task', after: ['busy'] });
    expect(runStore.runs().find(r => r.target.kind === 'new')?.returnTo).toBe('origin');
  });

  it('stop_chat and continue_chat ask the owner as create_chat does; cancel_queued does not', async () => {
    const { profile } = await withControl();
    const safe = Object.fromEntries(profile.tools.map(t => [t.name, t.safe]));
    expect(safe).toMatchObject({ create_chat: false, continue_chat: false, stop_chat: false, cancel_queued: true });
  });

  it('stop_chat stops a worker as Stop does, with the reason as a note; idle is a no-op; another app\'s is refused', async () => {
    const { call, notes, cards } = await withControl();
    const r = await call('stop_chat', { id: 'busy', reason: 'Collides with Fix login' });
    expect(r.isError).toBe(false);
    expect(r.text).toContain('it is now idle');
    expect(JSON.parse(r.text.split('\n')[1]!)).toMatchObject({ stopped: true, state: 'idle', inFlight: { activity: 'Editing auth.ts' } });
    expect(cards().find(c => c.id === 'busy')).toMatchObject({ state: 'idle' });
    expect(notes).toEqual([['busy', 'Stopped by the project orchestrator: Collides with Fix login']]);
    expect((await call('stop_chat', { id: 'idle' })).text).toContain('nothing was stopped');
    expect(await call('stop_chat', { id: 'foreign' })).toMatchObject({ isError: true, text: expect.stringContaining('another app') });
    expect((await call('stop_chat', { id: 'other' })).isError).toBe(true);
  });

  it('continue_chat queues for a busy worker, steers with when "now", queues behind an owner\'s question, and project_chats shows it', async () => {
    const { call, sent, runStore } = await withControl();
    expect((await call('continue_chat', { id: 'busy', prompt: 'Rebase on main first' })).text).toContain('position 1');
    expect((await call('continue_chat', { id: 'busy', prompt: 'Use the v2 API', when: 'now' })).text).toContain('Not sent now: messages are queued ahead');
    expect((await call('continue_chat', { id: 'asking', prompt: 'Go on', when: 'now' })).text).toContain('waiting for its owner (a question)');
    expect((await call('continue_chat', { id: 'busy', prompt: 'x', when: 'idle' })).isError).toBe(true);
    expect((await call('continue_chat', { id: 'idle', prompt: 'Add a test' })).text).toBe(`Sent to "${session({ id: 'idle' }).name}" (idle).`);
    expect(sent).toEqual([['idle', fromOrchestrator('Add a test')]]);
    const chats = JSON.parse((await call('project_chats')).text) as { id: string; queued?: { count: number; next: string } }[];
    expect(chats.find(c => c.id === 'busy')?.queued).toMatchObject({ count: 2, next: 'Rebase on main first' });
    expect(chats.find(c => c.id === 'asking')?.queued).toMatchObject({ count: 1 });
    const [first] = runStore.messagesFor('busy');
    expect((await call('cancel_queued', { run: first!.id })).text).toContain('Cancelled');
    const [rest] = runStore.messagesFor('busy');
    expect((await call('cancel_queued', { id: 'busy' })).text).toBe(`Cancelled the queued message ${rest!.id}.`);
    expect(runStore.messagesFor('busy')).toEqual([]);
  });

  it('tells the orchestrator when it may stop a chat, to say which and why, and that the work stays uncommitted', () => {
    const { prompt } = projectProfile({ connection: 'claude-api', folder: '/work/a' }, {} as never);
    expect(prompt).toMatch(/Stop a worker \(stop_chat\) only when two chats collide .* or the owner asked/);
    expect(prompt).toMatch(/Say which chat you stopped and why/);
    expect(prompt).toMatch(/stays on disk, uncommitted/);
  });
});
