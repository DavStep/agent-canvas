// The app's own tools on an ACP agent (server/browser/offer.ts), against the stdio stub agent:
// which sessions are offered the stdio server, how long an offer lasts, and the approval card an
// app tool asks the owner on (askOwner).
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AcpAgentConfig } from '../../../shared/acp.ts';
import type { ChatItem, ChatState, ChatUpdate } from '../../../shared/chat.ts';
import type { ProjectProfile } from '../../agent/project.ts';
import { combineOffers, type OwnerAsk, type SessionRef, type SessionToolsOffer } from '../../browser/offer.ts';
import { applyUpdate } from '../chatLog.ts';
import { AcpEngine, type AcpEngineOptions } from './engine.ts';
import { AcpRecords } from './records.ts';

const STUB = fileURLToPath(new URL('../../../fixtures/acp/fake-agent.mjs', import.meta.url));
const SERVER = 'canvas_browser';
const ASK: OwnerAsk = { title: 'Let the browser open example.com?', detail: 'https://example.com/pricing', alwaysLabel: null };

// Each test runs its own copy of the stub: engine.test.ts ends agents with `pkill -f <the stub's
// path>`, which would end this file's agents too when the two files run side by side.
let agent: AcpAgentConfig;
let root: string;
let dir: string;
let outside: string;
let log: string;
const engines: AcpEngine[] = [];

/** An offer that records who asked, what each asker's id was at that moment, and each release. */
function offer() {
  const refs: SessionRef[] = [];
  const idsWhenAsked: (string | null)[] = [];
  const released: number[] = [];
  const sessionTools: SessionToolsOffer = {
    claude: () => { throw new Error('ACP agents take a stdio server'); },
    stdio: (ref) => {
      const n = refs.push(ref);
      idsWhenAsked.push(ref.id());
      return [{ name: SERVER, command: '/fake/node', args: ['browser-mcp.js', `--offer=${n}`], env: { CANVAS_BROWSER_TOKEN: `token-${n}`, CANVAS_BROWSER_PORT: '4100' }, release: () => { released.push(n); } }];
    },
  };
  return { sessionTools, refs, idsWhenAsked, released };
}
/** The offer as ACP's stdio McpServer: env as a list of name and value. */
const server = (n: number) => ({
  name: SERVER, command: '/fake/node', args: ['browser-mcp.js', `--offer=${n}`],
  env: [{ name: 'CANVAS_BROWSER_TOKEN', value: `token-${n}` }, { name: 'CANVAS_BROWSER_PORT', value: '4100' }],
});

async function make(over: Partial<AcpEngineOptions> = {}): Promise<AcpEngine> {
  const engine = new AcpEngine({
    agents: () => [agent], resolve: async (a) => a.command, env: { PATH: process.env.PATH ?? '' },
    records: await AcpRecords.load(null), shell: '/bin/sh', idleMs: 60_000, ...over,
  });
  engines.push(engine);
  return engine;
}

async function watch(e: AcpEngine, id: string): Promise<{ state: () => ChatState }> {
  let state: ChatState | null = null;
  const queued: ChatUpdate[] = [];
  const s = await e.open(id, (u) => { if (state) state = applyUpdate(state, u); else queued.push(u); });
  state = queued.reduce(applyUpdate, s);
  return { state: () => state! };
}

const until = async (cond: () => boolean, ms = 8000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
};

const start = (e: AcpEngine, text: string, options?: Parameters<AcpEngine['start']>[1]) =>
  e.start({ provider: 'acp', agent: 'fake', cwd: dir, model: null, effort: null, mode: null, text, images: [] }, options);
const approvals = (s: ChatState) => s.items.filter((i): i is Extract<ChatItem, { kind: 'approval' }> => i.kind === 'approval');
/** What the agent was sent for session/new and session/load, in order. */
const sent = async () => (await fs.readFile(log, 'utf8')).trim().split('\n').map((l) => JSON.parse(l) as { method: string; params: { mcpServers: unknown } });

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'acp-tools-')));
  dir = path.join(root, 'project');
  outside = path.join(root, 'outside');
  log = path.join(root, 'params.jsonl');
  for (const d of [dir, outside]) await fs.mkdir(d, { recursive: true });
  await fs.writeFile(path.join(dir, 'README.md'), '# Fake readme\n');
  await fs.writeFile(path.join(outside, 'notes.txt'), 'made-up notes\n');
  await fs.copyFile(STUB, path.join(root, 'tools-agent.mjs'));
  agent = { id: 'fake', name: 'Fake Agent', command: process.execPath, args: [path.join(root, 'tools-agent.mjs')], env: { FAKE_ACP_PARAMS_LOG: log }, icon: 'agent' };
});
afterEach(async () => {
  await Promise.all(engines.splice(0).map((e) => e.stop()));
  await fs.rm(root, { recursive: true, force: true });
});

describe('ACP session tools: who is offered them, and for how long', () => {
  it('a new work session is created with the stdio server; its id is unknown until the session exists', async () => {
    const { sessionTools, refs, idsWhenAsked, released } = offer();
    const e = await make({ sessionTools });
    const id = await start(e, 'write a.txt');
    expect((await sent())[0]).toMatchObject({ method: 'session/new', params: { cwd: dir, mcpServers: [server(1)] } });
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatchObject({ provider: 'acp', cwd: dir });
    expect(idsWhenAsked).toEqual([null]);
    expect(refs[0]!.id()).toBe(id);
    expect(released).toEqual([]);
    // Quit: the offer is released.
    await e.stop();
    expect(released).toEqual([1]);
  });

  it('a reopened session is loaded with a new offer, by its own id: the one its old process ran ended with that process', async () => {
    const { sessionTools, refs, idsWhenAsked, released } = offer();
    const records = await AcpRecords.load(null);
    const first = await make({ sessionTools, records });
    const id = await start(first, 'write a.txt');
    const chat = await watch(first, id);
    await until(() => chat.state().turn === 'idle');
    await first.stop();
    expect(released).toEqual([1]);

    const again = await make({ sessionTools, records });
    await watch(again, id);
    const load = (await sent()).find((l) => l.method === 'session/load');
    expect(load?.params.mcpServers).toEqual([server(2)]);
    expect(refs[1]).toMatchObject({ provider: 'acp', cwd: dir });
    expect(idsWhenAsked).toEqual([null, id]);
    // Opened again while it runs: no second offer for the same run.
    await watch(again, id);
    expect(refs).toHaveLength(2);
  });

  it('the agent’s process ending releases the offer its server ran on', async () => {
    const { sessionTools, released } = offer();
    const e = await make({ sessionTools });
    const id = await start(e, 'wait');
    const chat = await watch(e, id);
    await until(() => chat.state().items.some((i) => i.kind === 'assistant'));
    const { execSync } = await import('node:child_process');
    execSync(`pkill -f ${JSON.stringify(agent.args[0])}`);
    await until(() => chat.state().owner === 'nobody');
    expect(released).toEqual([1]);
  });

  it('releases earlier offers and allows sign-out after a tool factory throws', async () => {
    const { sessionTools, released } = offer();
    const broken = { claude: () => [], stdio: () => { throw new Error('cannot open socket'); } };
    const engine = await make({ sessionTools: combineOffers(sessionTools, broken) });
    await expect(start(engine, 'hello')).rejects.toThrow('cannot open socket');
    expect(released).toEqual([1]);
    expect(engine.views()).toEqual([]);
    const release = await engine.reserveLogins(a => a.id === agent.id);
    release();
  });

  it('allows sign-out after a project start without an available tool server', async () => {
    const engine = await make();
    const project: ProjectProfile = { connection: 'claude-login', prompt: 'Coordinate.', tools: [] };
    await expect(start(engine, 'hello', { project })).rejects.toThrow('Project orchestrators cannot run');
    const release = await engine.reserveLogins(a => a.id === agent.id);
    release();
  });

  it('combined offers send one server each, and each is released', async () => {
    const { sessionTools, released } = offer();
    let designReleased = 0;
    const design: SessionToolsOffer = {
      claude: () => [],
      stdio: () => [{ name: 'canvas_design', command: '/usr/bin/nc', args: ['-U', '/tmp/design.sock'], env: {}, release: () => { designReleased++; } }],
    };
    const e = await make({ sessionTools: combineOffers(sessionTools, design) });
    await start(e, 'write a.txt');
    expect((await sent())[0]?.params.mcpServers).toEqual([server(1), { name: 'canvas_design', command: '/usr/bin/nc', args: ['-U', '/tmp/design.sock'], env: [] }]);
    await e.stop();
    expect(released).toEqual([1]);
    expect(designReleased).toBe(1);
  });

  it('an offer of nothing, and no offer at all, send no servers', async () => {
    const none = await make({ sessionTools: { claude: () => [], stdio: () => [] } });
    await start(none, 'write a.txt');
    const plain = await make();
    await start(plain, 'write b.txt');
    expect((await sent()).map((l) => l.params.mcpServers)).toEqual([[], []]);
  });

  it('a project orchestrator gets its own tools and instructions, never the work tools', async () => {
    const bound: string[] = [];
    const project = { connection: 'claude-login', prompt: 'Coordinate this project.', tools: [], bind: (id: string) => bound.push(id) } as unknown as ProjectProfile;
    const { sessionTools, refs } = offer();
    let released = 0;
    const own = { name: 'canvas', command: '/usr/bin/nc', args: ['-U', '/tmp/x.sock'], env: {}, release: () => { released++; } };
    const e = await make({ sessionTools, projectTools: () => own });
    const id = await start(e, 'hello', { project });
    const first = (await sent())[0] as { params: { mcpServers: unknown; systemPrompt?: unknown } };
    expect(first.params.mcpServers).toEqual([{ name: 'canvas', command: '/usr/bin/nc', args: ['-U', '/tmp/x.sock'], env: [] }]);
    expect(first.params.systemPrompt).toEqual({ mode: 'append', content: [{ type: 'text', text: 'Coordinate this project.' }] });
    expect(refs).toEqual([]);
    expect(bound).toEqual([`acp:${id}`]);
    // It reads, but a command it asks to run is refused without asking the owner: it hands that on.
    const chat = await watch(e, id);
    await until(() => chat.state().turn === 'idle' && chat.state().items.some(i => i.kind === 'assistant' && i.text.includes('Not allowed')));
    expect(approvals(chat.state())).toEqual([expect.objectContaining({ status: 'denied' })]);
    expect(e.busy()).toEqual([]);
    await e.stop();
    expect(released).toBe(1);
  });

  it('a project orchestrator cannot write files or start terminals through the app', async () => {
    const project = { connection: 'codex-login', prompt: 'Coordinate.', tools: [] } as unknown as ProjectProfile;
    const e = await make({ projectTools: () => ({ name: 'canvas', command: '/usr/bin/nc', args: [], env: {}, release() {} }) });
    const id = await start(e, 'write a.txt', { project });
    const chat = await watch(e, id);
    await until(() => chat.state().turn === 'idle');
    await expect(fs.stat(path.join(dir, 'a.txt'))).rejects.toThrow();
  });

  it('a reopened orchestrator is offered its own tools again, found by its card id', async () => {
    const project = { connection: 'claude-login', prompt: 'Coordinate.', tools: [] } as unknown as ProjectProfile;
    const records = await AcpRecords.load(null);
    const first = await make({ records, projectTools: () => ({ name: 'canvas', command: '/usr/bin/nc', args: ['a'], env: {}, release() {} }) });
    const id = await start(first, 'hello', { project });
    await first.stop();
    const asked: string[] = [];
    const { sessionTools, refs } = offer();
    const again = await make({ records, sessionTools, projectFor: card => { asked.push(card); return project; },
      projectTools: () => ({ name: 'canvas', command: '/usr/bin/nc', args: ['b'], env: {}, release() {} }) });
    await watch(again, id);
    const loads = (await sent()).filter(m => m.method === 'session/load');
    expect(loads.at(-1)?.params.mcpServers).toEqual([{ name: 'canvas', command: '/usr/bin/nc', args: ['b'], env: [] }]);
    expect(asked).toContain(`acp:${id}`);
    expect(refs).toEqual([]);
  });
});

describe('ACP adopt: an orchestrator moved to this login from another', () => {
  it('loads the copied conversation as one card with the orchestrator\'s tools, and waits while it is still open', async () => {
    const bound: string[] = [];
    const project = { connection: 'codex-login', prompt: 'Coordinate.', tools: [], bind: (card: string) => bound.push(card) } as unknown as ProjectProfile;
    const records = await AcpRecords.load(null);
    const tools = () => ({ name: 'canvas', command: '/usr/bin/nc', args: ['moved'], env: {}, release() {} });
    const e = await make({ records, projectTools: tools });
    const req = { agent: 'fake', sessionId: 'thread-1', cwd: dir, title: 'Project orchestrator', model: null, effort: null };
    const id = await e.adopt(req, project);
    const calls = await sent();
    expect(calls.some(m => m.method === 'session/new')).toBe(false);
    expect(calls.find(m => m.method === 'session/load')).toMatchObject({ params: { sessionId: 'thread-1', cwd: dir, mcpServers: [{ name: 'canvas', command: '/usr/bin/nc', args: ['moved'], env: [] }] } });
    expect(bound).toEqual([`acp:${id}`]);
    const chat = await watch(e, id);
    expect(chat.state().items.map(i => i.kind)).toEqual(['user', 'assistant']);
    // Loading it again in the same process could answer from the copy it holds: refused for now.
    expect(e.holds('fake', 'thread-1')).toBe(true);
    await expect(e.adopt(req, project)).rejects.toThrow(/still has the conversation open/);
    await e.stop();
    // Once that process is gone, coming back uses the same card.
    const again = await make({ records, projectTools: tools });
    expect(await again.adopt(req, project)).toBe(id);
    expect(records.all().filter(r => r.sessionId === 'thread-1')).toHaveLength(1);
  });
});

describe('ACP askOwner: an app tool asks the owner on an approval card', () => {
  it('withdraws only the expired local prompt', async () => {
    const e = await make();
    const id = await start(e, 'wait');
    const chat = await watch(e, id);
    await until(() => chat.state().items.some((i) => i.kind === 'assistant'));
    const controller = new AbortController();
    let dismissed = false;
    const first = e.askOwner(id, { ...ASK, signal: controller.signal, onDismiss: () => { dismissed = true; } });
    const second = e.askOwner(id, ASK);
    controller.abort();
    expect(await first).toBe('deny');
    expect(dismissed).toBe(true);
    expect(approvals(chat.state()).map(i => i.status)).toEqual(['expired', 'pending']);
    await e.answerApproval(id, approvals(chat.state())[1]!.id, 'allow');
    expect(await second).toBe('allow');
  });

  it('shows the card as given, counts as waiting on the owner, and answers allow and deny through answerApproval', async () => {
    const e = await make();
    const id = await start(e, 'wait');
    const chat = await watch(e, id);
    await until(() => chat.state().items.some((i) => i.kind === 'assistant'));
    const asked = e.askOwner(id, ASK);
    const card = approvals(chat.state())[0]!;
    expect(card).toMatchObject({ kind: 'approval', toolItemId: null, title: ASK.title, detail: ASK.detail, alwaysLabel: null, status: 'pending' });
    expect(e.busy()).toEqual([{ sessionId: id, reason: 'approval' }]);
    expect(e.views().find((v) => v.id === `acp:${id}`)).toMatchObject({ state: 'needs_you', need: 'permission' });
    // No "Always allow" was offered for this one.
    await expect(e.answerApproval(id, card.id, 'allowAlways')).rejects.toThrow('"Always allow" is not offered for this request');
    await e.answerApproval(id, card.id, 'allow');
    expect(await asked).toBe('allow');
    expect(approvals(chat.state())[0]).toMatchObject({ status: 'allowed' });
    expect(e.busy()).toEqual([{ sessionId: id, reason: 'turn' }]);

    const again = e.askOwner(id, ASK);
    await e.answerApproval(id, approvals(chat.state())[1]!.id, 'deny');
    expect(await again).toBe('deny');
    expect(approvals(chat.state())[1]).toMatchObject({ status: 'denied' });
  });

  it('"Always allow" is the asker’s to remember: it grants the session no path outside its folder', async () => {
    const e = await make();
    const file = path.join(outside, 'notes.txt');
    const id = await start(e, 'wait');
    const chat = await watch(e, id);
    await until(() => chat.state().items.some((i) => i.kind === 'assistant'));
    // The detail's first line is what a scope ask would remember: an owner ask must not.
    const asked = e.askOwner(id, { title: 'Let the browser upload this file?', detail: `${file}\n\nTo example.com.`, alwaysLabel: 'this file, for this session' });
    const card = approvals(chat.state())[0]!;
    expect(card).toMatchObject({ alwaysLabel: 'this file, for this session' });
    await e.answerApproval(id, card.id, 'allowAlways');
    expect(await asked).toBe('allowAlways');
    expect(approvals(chat.state())[0]).toMatchObject({ status: 'allowedAlways' });
    await e.interrupt(id);
    await until(() => chat.state().turn === 'idle');
    // The agent now reads that very file: the owner is still asked.
    await e.send(id, `read ${file}`, []);
    await until(() => approvals(chat.state()).length === 2);
    expect(approvals(chat.state())[1]).toMatchObject({ title: 'Allow Fake Agent to read a file outside the project folder?', status: 'pending' });
    await e.answerApproval(id, approvals(chat.state())[1]!.id, 'deny');
    await until(() => chat.state().turn === 'idle');
  });

  it('Stop denies it and the card expires; so does the turn ending', async () => {
    const e = await make();
    const id = await start(e, 'wait');
    const chat = await watch(e, id);
    await until(() => chat.state().items.some((i) => i.kind === 'assistant'));
    const asked = e.askOwner(id, ASK);
    await e.interrupt(id);
    expect(await asked).toBe('deny');
    expect(approvals(chat.state())[0]).toMatchObject({ status: 'expired' });
    await until(() => chat.state().turn === 'idle');
    expect(e.busy()).toEqual([]);

    await e.send(id, 'write a.txt', []);
    const again = e.askOwner(id, ASK);
    await until(() => chat.state().turn === 'idle');
    expect(await again).toBe('deny');
    expect(approvals(chat.state())[1]).toMatchObject({ status: 'expired' });
  });

  it('quitting denies it; a session with no process here is denied at once, with no card', async () => {
    const records = await AcpRecords.load(null);
    const e = await make({ records });
    expect(await e.askOwner('no-such-session', ASK)).toBe('deny');
    const id = await start(e, 'wait');
    const chat = await watch(e, id);
    await until(() => chat.state().items.some((i) => i.kind === 'assistant'));
    const asked = e.askOwner(id, ASK);
    await e.stop();
    expect(await asked).toBe('deny');
    expect(approvals(chat.state())[0]).toMatchObject({ status: 'expired' });
    expect(await e.askOwner(id, ASK)).toBe('deny');
    expect(approvals(chat.state())).toHaveLength(1);
  });
});
