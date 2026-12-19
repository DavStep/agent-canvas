// The app's own tools on Codex (server/browser/offer.ts): which threads are offered the stdio
// server, how long an offer lasts, what Codex asks on the server's behalf, and the approval card
// an app tool asks the owner on (askOwner).
import { describe, expect, it } from 'vitest';
import type { NewSessionRequest } from '../../../shared/bridge.ts';
import type { ChatItem, ChatState, ChatUpdate } from '../../../shared/chat.ts';
import type { CodexCanvasAgent } from '../../agent/codex.ts';
import { combineOffers, type OwnerAsk, type SessionRef, type SessionToolsOffer } from '../../browser/offer.ts';
import { CODEX_STRICT_PROFILE } from '../../safety/providers.ts';
import { applyUpdate } from '../chatLog.ts';
import { CodexEngine, type CodexEngineOptions } from './engine.ts';
import { FakeAppServer, THREAD_ID as T } from './fakeAppServer.ts';

const SERVER = 'canvas_browser';
const KEY = `mcp_servers.${SERVER}`;
const ASK: OwnerAsk = { title: 'Let the browser open example.com?', detail: 'https://example.com/pricing', alwaysLabel: null };

/** An offer that records who asked, what each asker's id was at that moment, and each release. */
function offer() {
  const refs: SessionRef[] = [];
  const idsWhenAsked: (string | null)[] = [];
  const released: number[] = [];
  const sessionTools: SessionToolsOffer = {
    claude: () => { throw new Error('Codex takes a stdio server'); },
    stdio: (ref) => {
      const n = refs.push(ref);
      idsWhenAsked.push(ref.id());
      return [{ name: SERVER, command: '/fake/node', args: ['browser-mcp.js', `--offer=${n}`], env: { CANVAS_BROWSER_TOKEN: `token-${n}` }, release: () => { released.push(n); } }];
    },
  };
  return { sessionTools, refs, idsWhenAsked, released };
}

/** A second app server (as the design board's), recording its releases by name. */
const DESIGN = 'canvas_design';
function designOffer(released: string[]): SessionToolsOffer {
  return {
    claude: () => [],
    stdio: () => [{ name: DESIGN, command: '/usr/bin/nc', args: ['-U', '/tmp/design.sock'], env: {}, release: () => { released.push(DESIGN); } }],
  };
}
const config = (n: number) => ({ command: '/fake/node', args: ['browser-mcp.js', `--offer=${n}`], env: { CANVAS_BROWSER_TOKEN: `token-${n}` }, startup_timeout_sec: 20, tool_timeout_sec: 300 });

function setup(opts: Partial<CodexEngineOptions> = {}) {
  const fake = new FakeAppServer();
  const engine = new CodexEngine({
    codexPath: '/fake/bin/codex', spawn: fake.spawn, now: () => 1795000300000, pollMs: 60_000, elsewhere: (id) => fake.lockedElsewhere.has(id),
    home: '/Users/owner', ...opts,
  });
  let state: ChatState | null = null;
  const open = async (id = T): Promise<ChatState> => {
    state = await engine.open(id, (u: ChatUpdate) => { if (state) state = applyUpdate(state, u); });
    return state;
  };
  const approvals = () => state!.items.filter((i): i is Extract<ChatItem, { kind: 'approval' }> => i.kind === 'approval');
  const until = async (cond: () => unknown, what = 'condition'): Promise<void> => {
    for (let n = 0; n < 400; n++) {
      if (cond()) return;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error(`timed out waiting for ${what}`);
  };
  /** What the engine answered server requests with (never a reply to a client request). */
  const replies = () => fake.sent.filter((m) => m.method === undefined);
  return { fake, engine, open, approvals, until, replies, current: () => state! };
}

const request = (over: Partial<NewSessionRequest> = {}): NewSessionRequest =>
  ({ provider: 'codex', cwd: '/work/demo', model: null, effort: null, mode: null, text: 'Hi', images: [], ...over });
const elicitation = (id: number, threadId: string, serverName: string) => ({
  id, method: 'mcpServer/elicitation/request',
  params: { threadId, turnId: null, serverName, environmentId: null, mode: 'form', _meta: null, message: 'Allow this tool call?', requestedSchema: { type: 'object', properties: {} } },
});

describe('Codex session tools: who is offered them', () => {
  it('a new work thread is started with the server in its config; its id is unknown until thread/start answers', async () => {
    const { sessionTools, refs, idsWhenAsked } = offer();
    const { fake, engine } = setup({ sessionTools });
    try {
      const id = await engine.start(request());
      expect(fake.requests('thread/start')).toEqual([{ cwd: '/work/demo', model: 'demo-mini', config: { [KEY]: config(1) } }]);
      expect(refs).toHaveLength(1);
      expect(refs[0]).toMatchObject({ provider: 'codex', cwd: '/work/demo' });
      expect(idsWhenAsked).toEqual([null]);
      expect(refs[0]!.id()).toBe(id);
    } finally { await engine.stop(); }
  });

  it('a Strict thread keeps its permissions profiles beside the server', async () => {
    const { sessionTools } = offer();
    const { fake, engine } = setup({ sessionTools });
    try {
      await engine.start(request({ safety: 'strict' }));
      const sent = fake.requests('thread/start')[0];
      expect(sent).toMatchObject({ approvalPolicy: 'untrusted', permissions: CODEX_STRICT_PROFILE });
      expect(sent.config[KEY]).toEqual(config(1));
      expect(sent.config).toHaveProperty(`permissions.${CODEX_STRICT_PROFILE}`);
    } finally { await engine.stop(); }
  });

  it('a resumed thread is offered them by its own id', async () => {
    const { sessionTools, refs, idsWhenAsked } = offer();
    const { fake, engine, open } = setup({ sessionTools });
    try {
      await open();
      await engine.send(T, 'Carry on', []);
      expect(fake.requests('thread/resume')[0]).toMatchObject({ threadId: T, config: { [KEY]: config(1) } });
      expect(refs[0]).toMatchObject({ provider: 'codex', cwd: fake.thread.cwd });
      expect(idsWhenAsked).toEqual([T]);
    } finally { await engine.stop(); }
  });

  it('Move here resumes with them too', async () => {
    const { sessionTools } = offer();
    const { fake, engine, open } = setup({ sessionTools });
    try {
      await open();
      expect(await engine.moveHere(T)).toBe(true);
      expect(fake.requests('thread/resume')[0]).toMatchObject({ threadId: T, config: { [KEY]: config(1) } });
    } finally { await engine.stop(); }
  });

  it('combined offers each go in the config under their own name, and each is released', async () => {
    const { sessionTools, released } = offer();
    const designReleased: string[] = [];
    const { fake, engine } = setup({ sessionTools: combineOffers(sessionTools, designOffer(designReleased)) });
    try {
      await engine.start(request());
      expect(fake.requests('thread/start')[0].config).toEqual({
        [KEY]: config(1),
        [`mcp_servers.${DESIGN}`]: { command: '/usr/bin/nc', args: ['-U', '/tmp/design.sock'], env: {}, startup_timeout_sec: 20, tool_timeout_sec: 300 },
      });
    } finally { await engine.stop(); }
    expect(released).toEqual([1]);
    expect(designReleased).toEqual([DESIGN]);
  });

  it('an offer of nothing changes nothing', async () => {
    const { fake, engine, open } = setup({ sessionTools: { claude: () => [], stdio: () => [] } });
    try {
      await engine.start(request());
      expect(fake.requests('thread/start')).toEqual([{ cwd: '/work/demo', model: 'demo-mini' }]);
      await open('other-thread');
      await engine.send('other-thread', 'Carry on', []);
      expect(fake.requests('thread/resume')[0]).not.toHaveProperty('config');
    } finally { await engine.stop(); }
  });

  it('the app’s own coordinators are never offered them: the canvas agent’s thread, a project orchestrator', async () => {
    const cwd = '/data/agent';
    const project = { connection: 'codex-api' as const, prompt: 'Coordinate this project.', tools: [] };
    const agent: CodexCanvasAgent = { cwd, auth: { command: '/key-helper', args: [] }, api: {} as CodexCanvasAgent['api'], projectFor: (id) => (id === 'orchestrator' ? project : undefined) };
    const { sessionTools, refs } = offer();
    const { fake, engine, open } = setup({ sessionTools, agent });
    try {
      Object.assign(fake.config, { mcp_servers: { project_tools: { command: '/tool' } } });
      await engine.start(request({ cwd }));
      expect(Object.keys(fake.requests('thread/start')[0].config)).toEqual(['model_providers.canvas_openai']);
      await engine.start(request(), { project });
      expect(fake.requests('thread/start')[1].config).toMatchObject({ 'model_providers.canvas_openai': expect.any(Object), 'features.shell_tool': false, 'features.multi_agent': false, 'mcp_servers.project_tools.enabled': false });
      expect(fake.requests('thread/start')[1].config).not.toHaveProperty(KEY);
      // Reopened by its thread id: still the orchestrator, still without them.
      await open('orchestrator');
      await engine.send('orchestrator', 'Carry on', []);
      expect(fake.requests('thread/resume')[0].config).toMatchObject({ 'model_providers.canvas_openai': expect.any(Object), 'features.shell_tool': false, 'features.multi_agent': false, 'mcp_servers.project_tools.enabled': false });
      expect(fake.requests('thread/resume')[0].config).not.toHaveProperty(KEY);
      expect(refs).toEqual([]);
    } finally { await engine.stop(); }
  });
});

describe('Codex session tools: how long an offer lasts', () => {
  it('one offer per thread while the server holds it; it is released when the server lets the thread go, and a later resume gets a new one', async () => {
    const { sessionTools, refs, released } = offer();
    const { fake, engine, open, until, current } = setup({ sessionTools });
    try {
      const id = await engine.start(request());
      await open(id);
      await fake.replay('turn-text.jsonl');
      await until(() => current().turn === 'idle', 'turn idle');
      // The chat closes: the engine lets go, but the server keeps the thread (and the server it
      // started for it) for a while. Reopened meanwhile, it is resumed with the same offer.
      engine.close(id);
      await open(id);
      await engine.send(id, 'More', []);
      expect(fake.requests('thread/resume')[0].config[KEY]).toEqual(config(1));
      expect(refs).toHaveLength(1);
      expect(released).toEqual([]);
      await fake.replay('turn-text.jsonl');
      await until(() => current().turn === 'idle', 'turn idle again');

      // The server unloads it: that server process ended with the thread.
      fake.unload(id);
      await until(() => released.length === 1, 'the release');
      expect(released).toEqual([1]);
      await until(() => current().owner === 'nobody', 'the chat to be let go');
      await engine.send(id, 'Again', []);
      expect(fake.requests('thread/resume')[1].config[KEY]).toEqual(config(2));
      expect(refs).toHaveLength(2);
    } finally { await engine.stop(); }
    // Quit: what is still offered is released.
    expect(released).toEqual([1, 2]);
  });

  it('an offer made for a start or a resume that fails is released', async () => {
    const { sessionTools, released } = offer();
    const { fake, engine, open } = setup({ sessionTools });
    try {
      fake.lockedElsewhere.add(T);
      await open();
      expect(await engine.moveHere(T)).toBe(false);
      expect(released).toEqual([1]);
    } finally { await engine.stop(); }
    const failing = setup({ sessionTools, requestTimeoutMs: 30 });
    try {
      failing.fake.hangs.add('thread/start');
      await expect(failing.engine.start(request())).rejects.toThrow();
      expect(released).toEqual([1, 2]);
    } finally { await failing.engine.stop(); }
  });

  it('the app server dying releases every offer', async () => {
    const { sessionTools, released } = offer();
    const { fake, engine, until } = setup({ sessionTools });
    try {
      await engine.start(request());
      fake.crash();
      await until(() => released.length === 1, 'the release');
    } finally { await engine.stop(); }
    expect(released).toEqual([1]);
  });
});

describe('Codex session tools: what Codex asks on a server’s behalf', () => {
  it('accepts for the server a thread was offered, and declines every other', async () => {
    const { sessionTools } = offer();
    const { fake, engine, until } = setup({ sessionTools });
    try {
      const id = await engine.start(request());
      fake.write(elicitation(901, id, SERVER));
      fake.write(elicitation(902, id, 'tickets'));
      fake.write(elicitation(903, 'another-thread', SERVER));
      await until(() => fake.replyTo(903), 'the replies');
      expect(fake.replyTo(901)?.result).toEqual({ action: 'accept', content: {}, _meta: null });
      expect(fake.replyTo(902)?.result).toEqual({ action: 'decline', content: null, _meta: null });
      expect(fake.replyTo(903)?.result).toEqual({ action: 'decline', content: null, _meta: null });
    } finally { await engine.stop(); }
  });

  it('accepts for each of the servers a thread was offered', async () => {
    const { sessionTools } = offer();
    const { fake, engine, until } = setup({ sessionTools: combineOffers(sessionTools, designOffer([])) });
    try {
      const id = await engine.start(request());
      fake.write(elicitation(901, id, SERVER));
      fake.write(elicitation(902, id, DESIGN));
      fake.write(elicitation(903, id, 'tickets'));
      await until(() => fake.replyTo(903), 'the replies');
      expect(fake.replyTo(901)?.result).toEqual({ action: 'accept', content: {}, _meta: null });
      expect(fake.replyTo(902)?.result).toEqual({ action: 'accept', content: {}, _meta: null });
      expect(fake.replyTo(903)?.result).toEqual({ action: 'decline', content: null, _meta: null });
    } finally { await engine.stop(); }
  });

  it('declines all of them when nothing was offered', async () => {
    const { fake, engine, until } = setup();
    try {
      const id = await engine.start(request());
      fake.write(elicitation(901, id, SERVER));
      await until(() => fake.replyTo(901), 'the reply');
      expect(fake.replyTo(901)?.result).toEqual({ action: 'decline', content: null, _meta: null });
    } finally { await engine.stop(); }
  });
});

describe('Codex askOwner: an app tool asks the owner on an approval card', () => {
  it('shows the card as given, counts as waiting on the owner, and answers allow and deny through answerApproval, with nothing sent to Codex', async () => {
    const { engine, open, approvals, until, replies } = setup();
    try {
      const id = await engine.start(request());
      await open(id);
      const asked = engine.askOwner(id, ASK);
      await until(() => approvals().length === 1, 'the card');
      const card = approvals()[0]!;
      expect(card).toMatchObject({ kind: 'approval', toolItemId: null, title: ASK.title, detail: ASK.detail, alwaysLabel: null, status: 'pending' });
      expect(engine.busy()).toEqual([{ sessionId: id, reason: 'approval' }]);
      // No "Always allow" was offered for this one.
      await expect(engine.answerApproval(id, card.id, 'allowAlways')).rejects.toThrow('"Always allow" is not offered for this request');
      await engine.answerApproval(id, card.id, 'allow');
      expect(await asked).toBe('allow');
      expect(approvals()[0]).toMatchObject({ status: 'allowed' });
      expect(engine.busy()).toEqual([{ sessionId: id, reason: 'turn' }]);

      const again = engine.askOwner(id, ASK);
      await until(() => approvals().length === 2, 'the second card');
      await engine.answerApproval(id, approvals()[1]!.id, 'deny');
      expect(await again).toBe('deny');
      expect(approvals()[1]).toMatchObject({ status: 'denied' });
      // No request of Codex's stood behind either: nothing was answered.
      expect(replies()).toEqual([]);
    } finally { await engine.stop(); }
  });

  it('"Always allow" is offered when the asker names what it covers', async () => {
    const { engine, open, approvals, until } = setup();
    try {
      const id = await engine.start(request());
      await open(id);
      const asked = engine.askOwner(id, { ...ASK, alwaysLabel: 'this site, for this session' });
      await until(() => approvals().length === 1, 'the card');
      expect(approvals()[0]).toMatchObject({ alwaysLabel: 'this site, for this session' });
      await engine.answerApproval(id, approvals()[0]!.id, 'allowAlways');
      expect(await asked).toBe('allowAlways');
      expect(approvals()[0]).toMatchObject({ status: 'allowedAlways' });
    } finally { await engine.stop(); }
  });

  it('Stop denies it at once and the card expires; so does the turn ending', async () => {
    const { fake, engine, open, approvals, until, replies, current } = setup();
    try {
      const id = await engine.start(request());
      await open(id);
      const asked = engine.askOwner(id, ASK);
      await until(() => approvals().length === 1, 'the card');
      await engine.interrupt(id);
      expect(await asked).toBe('deny');
      expect(approvals()[0]).toMatchObject({ status: 'expired' });
      expect(fake.requests('turn/interrupt')).toHaveLength(1);

      const again = engine.askOwner(id, ASK);
      await until(() => approvals().length === 2, 'the second card');
      await fake.replay('turn-text.jsonl');
      await until(() => current().turn === 'idle', 'turn idle');
      expect(await again).toBe('deny');
      expect(approvals()[1]).toMatchObject({ status: 'expired' });
      expect(replies()).toEqual([]);
    } finally { await engine.stop(); }
  });

  it('quitting, and the app server dying, deny it', async () => {
    const { engine, open, approvals, until } = setup();
    const id = await engine.start(request());
    await open(id);
    const asked = engine.askOwner(id, ASK);
    await until(() => approvals().length === 1, 'the card');
    await engine.stop();
    expect(await asked).toBe('deny');
    expect(approvals()[0]).toMatchObject({ status: 'expired' });
    expect(engine.busy()).toEqual([]);
    expect(await engine.askOwner(id, ASK)).toBe('deny');

    const crashed = setup();
    try {
      const other = await crashed.engine.start(request());
      await crashed.open(other);
      const waiting = crashed.engine.askOwner(other, ASK);
      await crashed.until(() => crashed.approvals().length === 1, 'the card');
      crashed.fake.crash();
      expect(await waiting).toBe('deny');
      expect(crashed.approvals()[0]).toMatchObject({ status: 'expired' });
    } finally { await crashed.engine.stop(); }
  });

  it('a thread not held here is denied at once, with no card', async () => {
    const { engine, open, approvals } = setup();
    try {
      expect(await engine.askOwner('no-such-thread', ASK)).toBe('deny');
      await open();
      expect(await engine.askOwner(T, ASK)).toBe('deny');
      expect(approvals()).toEqual([]);
    } finally { await engine.stop(); }
  });
});

it('restores background tools on older coordinator threads without enabling configured servers or work tools', async () => {
  const { backgroundTools } = await import('../../agent/background.ts');
  const project = { connection: 'codex-api' as const, prompt: 'Use project_status.', tools: backgroundTools() };
  const agent: CodexCanvasAgent = { cwd: '/agent', auth: { command: '/fixture', args: [] },
    api: { background: {} } as CodexCanvasAgent['api'], projectFor: () => project };
  const { sessionTools, refs } = offer();
  const { fake, engine, open } = setup({ agent, sessionTools });
  try {
    Object.assign(fake.config, { mcp_servers: { canvas: { command: '/unrelated' } } });
    await open('old');
    await engine.send('old', 'Status', []);
    const resume = fake.requests('thread/resume')[0];
    expect(resume.developerInstructions).toContain('project_status');
    expect(resume.config['mcp_servers.canvas.enabled']).toBe(false);
    const offered = Object.keys(resume.config).filter(k => k.startsWith('mcp_servers.canvas_'));
    expect(offered).toHaveLength(1);
    expect(resume.config[offered[0]!]).toMatchObject({ command: '/usr/bin/nc', args: ['-U', expect.stringMatching(/\.sock$/)] });
    expect(refs).toEqual([]);
  } finally { await engine.stop(); }
});
