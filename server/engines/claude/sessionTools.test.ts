// The app's own tools on Claude Code (server/browser/offer.ts): which sessions are offered them,
// what reaches the Agent SDK, and the approval card an app tool asks the owner on (askOwner).
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { NewSessionRequest } from '../../../shared/bridge.ts';
import type { ChatItem, ChatState, ChatUpdate } from '../../../shared/chat.ts';
import type { ProjectProfile } from '../../agent/project.ts';
import { combineOffers, type OwnerAsk, type SessionRef, type SessionToolsOffer } from '../../browser/offer.ts';
import { claudeStrictSandbox } from '../../safety/providers.ts';
import { applyUpdate } from '../chatLog.ts';
import { ClaudeEngine, type ClaudeEngineOptions } from './engine.ts';
import { FakeSdk, NEW_SESSION_ID, SESSION_ID as S } from './fakeSdk.ts';
import type { McpLike, McpServerConfig, Options } from './sdk.ts';

const HISTORY = path.resolve(import.meta.dirname, '../../../fixtures/claude/history-basic.jsonl');
const SERVER = 'canvas_browser';
const ALLOWED = [`mcp__${SERVER}__open`, `mcp__${SERVER}__read`];
const ASK: OwnerAsk = { title: 'Let the browser open example.com?', detail: 'https://example.com/pricing', alwaysLabel: null };

const homes: string[] = [];
afterEach(async () => {
  await Promise.all(homes.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

/** An offer that records who asked, and what each asker's id was at that moment. */
function offer() {
  const refs: SessionRef[] = [];
  const idsWhenAsked: (string | null)[] = [];
  const sessionTools: SessionToolsOffer = {
    claude: (ref) => {
      refs.push(ref);
      idsWhenAsked.push(ref.id());
      return [{ name: SERVER, allowed: ALLOWED, tools: [{ name: 'open', description: 'Opens a page', shape: {}, handler: async () => ({ text: 'ok', isError: false }) }] }];
    },
    stdio: () => { throw new Error('Claude takes in-process tools'); },
  };
  return { sessionTools, refs, idsWhenAsked };
}

/** Stands in for the SDK's in-process server: what it was built from, so a test can tell it apart. */
const mcp: McpLike = { server: (name, tools) => ({ type: 'sdk', name, built: tools.map((t) => t.name) }) as unknown as McpServerConfig };

async function setup(opts: Partial<ClaudeEngineOptions> = {}) {
  const sdk = new FakeSdk();
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'ac-claude-tools-'));
  homes.push(home);
  const dir = path.join(home, 'projects', '-work-demo');
  await fs.mkdir(dir, { recursive: true });
  await fs.copyFile(HISTORY, path.join(dir, `${S}.jsonl`));
  const engine = new ClaudeEngine({ sdk, mcp, now: () => 1795000500000, claudeHome: home, ...opts });
  let state: ChatState | null = null;
  const open = async (id = S): Promise<ChatState> => {
    state = await engine.open(id, (u: ChatUpdate) => { if (state) state = applyUpdate(state, u); });
    return state;
  };
  const approvals = () => state!.items.filter((i): i is Extract<ChatItem, { kind: 'approval' }> => i.kind === 'approval');
  const until = async (cond: () => unknown, what = 'condition'): Promise<void> => {
    for (let n = 0; n < 2000; n++) {
      if (cond()) return;
      await new Promise((r) => setImmediate(r));
    }
    throw new Error(`timed out waiting for ${what}`);
  };
  return { sdk, engine, open, approvals, until };
}

const request = (over: Partial<NewSessionRequest> = {}): NewSessionRequest =>
  ({ provider: 'claude', cwd: '/work/new', model: null, effort: null, mode: null, text: 'Hello', images: [], ...over });
const BUILT = { type: 'sdk', name: SERVER, built: ['open'] };

describe('Claude session tools: who is offered them', () => {
  it('a new work session gets the server and its allowed tool ids; its id is unknown until Claude Code names it', async () => {
    const { sessionTools, refs, idsWhenAsked } = offer();
    const { sdk, engine } = await setup({ sessionTools });
    const id = await engine.start(request());
    expect(sdk.last.options.mcpServers).toEqual({ [SERVER]: BUILT });
    expect(sdk.last.options.allowedTools).toEqual(ALLOWED);
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatchObject({ provider: 'claude', cwd: '/work/new' });
    expect(idsWhenAsked).toEqual([null]);
    expect(id).toBe(NEW_SESSION_ID);
    expect(refs[0]!.id()).toBe(NEW_SESSION_ID);
    await engine.stop();
  });

  it('a resumed session is offered them again, by its own id', async () => {
    const { sessionTools, refs, idsWhenAsked } = offer();
    const { sdk, engine, open } = await setup({ sessionTools });
    await open();
    await engine.send(S, 'Carry on', []);
    expect(sdk.last.options).toMatchObject({ resume: S, mcpServers: { [SERVER]: BUILT }, allowedTools: ALLOWED });
    expect(refs[0]).toMatchObject({ provider: 'claude', cwd: '/work/demo' });
    expect(idsWhenAsked).toEqual([S]);
    await engine.stop();
  });

  it('a Strict session keeps them beside its sandbox', async () => {
    const { sessionTools } = offer();
    const { sdk, engine } = await setup({ sessionTools });
    await engine.start(request({ safety: 'strict' }));
    expect(sdk.last.options).toMatchObject({ permissionMode: 'default', mcpServers: { [SERVER]: BUILT }, allowedTools: ALLOWED });
    expect(sdk.last.options.sandbox).toEqual(claudeStrictSandbox());
    await engine.stop();
  });

  it('servers and allowed tools the extras bring are kept', async () => {
    const { sessionTools } = offer();
    const other = { type: 'stdio', command: '/fake/tickets', args: [] } as McpServerConfig;
    const extras = (): Partial<Options> => ({ mcpServers: { tickets: other }, allowedTools: ['Read'] });
    const { sdk, engine } = await setup({ sessionTools, extras });
    await engine.start(request());
    expect(sdk.last.options.mcpServers).toEqual({ tickets: other, [SERVER]: BUILT });
    expect(sdk.last.options.allowedTools).toEqual(['Read', ...ALLOWED]);
    await engine.stop();
  });

  it('combined offers reach the session as one server each, with every server’s allowed tool ids', async () => {
    const { sessionTools: browser } = offer();
    const design: SessionToolsOffer = {
      claude: () => [{ name: 'canvas_design', allowed: ['mcp__canvas_design__show'], tools: [{ name: 'show', description: 'Shows the board', shape: {}, handler: async () => ({ text: 'ok', isError: false }) }] }],
      stdio: () => [],
    };
    const { sdk, engine } = await setup({ sessionTools: combineOffers(browser, design) });
    await engine.start(request());
    expect(sdk.last.options.mcpServers).toEqual({ [SERVER]: BUILT, canvas_design: { type: 'sdk', name: 'canvas_design', built: ['show'] } });
    expect(sdk.last.options.allowedTools).toEqual([...ALLOWED, 'mcp__canvas_design__show']);
    await engine.stop();
  });

  it('an offer of nothing changes nothing', async () => {
    const sessionTools: SessionToolsOffer = { claude: () => [], stdio: () => [] };
    const { sdk, engine } = await setup({ sessionTools });
    await engine.start(request());
    expect(sdk.last.options.mcpServers).toBeUndefined();
    expect(sdk.last.options.allowedTools).toBeUndefined();
    await engine.stop();
  });

  it('the app’s own coordinators are never offered them: the canvas agent’s folder, a project orchestrator, an account query', async () => {
    const AGENT = '/data/agent';
    const project = { connection: 'claude-login', prompt: 'Coordinate this project.', tools: [] } as unknown as ProjectProfile;
    const { sessionTools, refs } = offer();
    const { sdk, engine } = await setup({ sessionTools, agentFolder: (cwd) => cwd === AGENT });
    await engine.start(request({ cwd: AGENT }));
    expect(sdk.last.options.mcpServers).toBeUndefined();
    expect(sdk.last.options.allowedTools).toBeUndefined();
    await engine.stop();

    const orchestrator = await setup({ sessionTools });
    await orchestrator.engine.start(request(), { project });
    expect(orchestrator.sdk.last.options.mcpServers).toBeUndefined();
    await orchestrator.engine.stop();

    const account = await setup({ sessionTools });
    await account.engine.account();
    expect(account.sdk.queries).toHaveLength(1);
    expect(account.sdk.last.options.mcpServers).toBeUndefined();
    await account.engine.stop();
    expect(refs).toEqual([]);
  });
});

describe('Claude askOwner: an app tool asks the owner on an approval card', () => {
  it('withdraws only the expired local prompt', async () => {
    const { engine, open, approvals, until } = await setup();
    const id = await engine.start(request());
    await open(id);
    const controller = new AbortController();
    let dismissed = false;
    const first = engine.askOwner(id, { ...ASK, signal: controller.signal, onDismiss: () => { dismissed = true; } });
    const second = engine.askOwner(id, ASK);
    await until(() => approvals().length === 2, 'both cards');
    controller.abort();
    expect(await first).toBe('deny');
    expect(dismissed).toBe(true);
    expect(approvals().map(i => i.status)).toEqual(['expired', 'pending']);
    await engine.answerApproval(id, approvals()[1]!.id, 'allow');
    expect(await second).toBe('allow');
  });

  it('shows the card as given, counts as waiting on the owner, and answers allow and deny through answerApproval', async () => {
    const { sdk, engine, open, approvals, until } = await setup();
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
    // Nothing of this went to Claude Code: no canUseTool call stood behind it.
    expect(sdk.last.permissions).toEqual([]);
    await engine.stop();
  });

  it('"Always allow" is offered when the asker names what it covers, in a Strict session too (the asker decides)', async () => {
    const { engine, open, approvals, until } = await setup();
    const id = await engine.start(request({ safety: 'strict' }));
    await open(id);
    const asked = engine.askOwner(id, { ...ASK, alwaysLabel: 'this site, for this session' });
    await until(() => approvals().length === 1, 'the card');
    expect(approvals()[0]).toMatchObject({ alwaysLabel: 'this site, for this session' });
    await engine.answerApproval(id, approvals()[0]!.id, 'allowAlways');
    expect(await asked).toBe('allowAlways');
    expect(approvals()[0]).toMatchObject({ status: 'allowedAlways' });
    await engine.stop();
  });

  it('Stop denies it and the card expires', async () => {
    const { sdk, engine, open, approvals, until } = await setup();
    const id = await engine.start(request());
    await open(id);
    const asked = engine.askOwner(id, ASK);
    await until(() => approvals().length === 1, 'the card');
    await engine.interrupt(id);
    expect(await asked).toBe('deny');
    expect(approvals()[0]).toMatchObject({ status: 'expired' });
    expect(sdk.last.calls).toContainEqual(['interrupt']);
    expect(engine.busy()).toEqual([{ sessionId: id, reason: 'turn' }]);
    await engine.stop();
  });

  it('quitting, and the process ending, deny it', async () => {
    const { engine, open, approvals, until } = await setup();
    const id = await engine.start(request());
    await open(id);
    const asked = engine.askOwner(id, ASK);
    await until(() => approvals().length === 1, 'the card');
    await engine.stop();
    expect(await asked).toBe('deny');
    expect(approvals()[0]).toMatchObject({ status: 'expired' });
    expect(engine.busy()).toEqual([]);

    const crashed = await setup();
    const other = await crashed.engine.start(request());
    await crashed.open(other);
    const waiting = crashed.engine.askOwner(other, ASK);
    await crashed.until(() => crashed.approvals().length === 1, 'the card');
    crashed.sdk.last.crash();
    expect(await waiting).toBe('deny');
    await crashed.until(() => crashed.approvals()[0]?.status === 'expired', 'the card to expire');
    await crashed.engine.stop();
  });

  it('a session not running here is denied at once, with no card', async () => {
    const { engine, open, approvals } = await setup();
    expect(await engine.askOwner('no-such-session', ASK)).toBe('deny');
    await open();
    expect(await engine.askOwner(S, ASK)).toBe('deny');
    expect(approvals()).toEqual([]);
    await engine.stop();
  });
});
