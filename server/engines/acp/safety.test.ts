// Safety levels on an ACP agent (shared/safety.ts), against the stdio stub agent. What the app
// itself does for the agent (permission answers, file reads and writes, terminals) follows the
// level; the sandbox tests run real commands, only ever in throwaway folders under the temp folder.
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AcpAgentConfig } from '../../../shared/acp.ts';
import type { ChatItem, ChatState, ChatUpdate } from '../../../shared/chat.ts';
import type { SafetyLevel } from '../../../shared/safety.ts';
import { applyUpdate } from '../chatLog.ts';
import { prepareSandbox, SANDBOX_EXEC, SandboxUnavailable, type PreparedSandbox } from '../../safety/sandbox.ts';
import { AcpEngine, type AcpEngineOptions } from './engine.ts';
import { AcpRecords } from './records.ts';

const STUB = fileURLToPath(new URL('../../../fixtures/acp/fake-agent.mjs', import.meta.url));
// Each test runs its own copy of the stub: engine.test.ts ends agents with `pkill -f <the stub's
// path>`, which would end this file's agents too when the two files run side by side.
let agent: AcpAgentConfig;
const HAS_SANDBOX = process.platform === 'darwin' && fsSync.existsSync(SANDBOX_EXEC);

let root: string;
let dir: string;
let outside: string;
let home: string;
const engines: AcpEngine[] = [];

async function make(over: Partial<AcpEngineOptions> = {}): Promise<AcpEngine> {
  const engine = new AcpEngine({
    agents: () => [agent], resolve: async (a) => a.command, env: { PATH: process.env.PATH ?? '' },
    records: await AcpRecords.load(null), shell: '/bin/sh', idleMs: 60_000, home,
    // The real sandbox, with a made-up home and its own temp root: nothing of the owner's is named.
    sandbox: (o) => prepareSandbox({ ...o, home, tmpRoot: path.join(root, 'tmp') }),
    ...over,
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

const start = (e: AcpEngine, text: string, safety?: SafetyLevel) =>
  e.start({ provider: 'acp', agent: 'fake', cwd: dir, model: null, effort: null, mode: null, text, images: [], ...(safety ? { safety } : {}) });
const approvals = (s: ChatState) => s.items.filter((i): i is Extract<ChatItem, { kind: 'approval' }> => i.kind === 'approval');
const lastSaid = (s: ChatState) => s.items.filter((i) => i.kind === 'assistant').at(-1);
const exists = (p: string) => fs.access(p).then(() => true, () => false);

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'acp-safety-')));
  dir = path.join(root, 'project');
  outside = path.join(root, 'outside');
  home = path.join(root, 'home');
  for (const d of [dir, outside, home, path.join(root, 'tmp')]) await fs.mkdir(d, { recursive: true });
  await fs.writeFile(path.join(dir, 'README.md'), '# Fake readme\n');
  await fs.writeFile(path.join(outside, 'notes.txt'), 'made-up notes\n');
  await fs.copyFile(STUB, path.join(root, 'safety-agent.mjs'));
  agent = { id: 'fake', name: 'Fake Agent', command: process.execPath, args: [path.join(root, 'safety-agent.mjs')], env: {}, icon: 'agent' };
});
afterEach(async () => {
  await Promise.all(engines.splice(0).map((e) => e.stop()));
  await fs.rm(root, { recursive: true, force: true });
});

describe('ACP safety levels', () => {
  it('a new session is Auto unless a level is asked: it asks, offers "always", and its commands are not sandboxed', async () => {
    let prepared = 0;
    const e = await make({ sandbox: async (o) => { prepared++; return prepareSandbox(o); } });
    const id = await start(e, 'Check the project');
    const chat = await watch(e, id);
    expect(chat.state().safety).toBe('auto');
    await until(() => approvals(chat.state()).length === 1);
    expect(approvals(chat.state())[0]!.alwaysLabel).not.toBeNull();
    await e.answerApproval(id, approvals(chat.state())[0]!.id, 'allow');
    await until(() => chat.state().turn === 'idle');
    expect(lastSaid(chat.state())).toMatchObject({ text: ' Done. The command printed fake-ok.' });
    expect(prepared).toBe(0);
  });

  it('a reopened session keeps the level saved for it', async () => {
    const records = await AcpRecords.load(null);
    const first = await make({ records });
    const id = await start(first, 'wait', 'strict');
    await first.stop();
    const again = await make({ records, safetyOf: (cardId) => (cardId === id ? 'strict' : null) });
    expect((await watch(again, id)).state().safety).toBe('strict');
    // Nothing saved: Auto, as before levels existed.
    const plain = await make({ records, safetyOf: () => null });
    expect((await watch(plain, id)).state().safety).toBe('auto');
  });

  describe('Strict', () => {
    it('each permission is reviewed: no "always" on the card, and the always answer is refused', async () => {
      const e = await make({ sandbox: async () => ({ exec: '/usr/bin/env', profile: '', tmp: root, env: {} }) });
      const id = await start(e, 'Check the project', 'strict');
      const chat = await watch(e, id);
      await until(() => approvals(chat.state()).length === 1);
      const card = approvals(chat.state())[0]!;
      expect(card).toMatchObject({ status: 'pending', alwaysLabel: null });
      await expect(e.answerApproval(id, card.id, 'allowAlways')).rejects.toThrow();
      expect(approvals(chat.state())[0]!.status).toBe('pending');
      await e.answerApproval(id, card.id, 'deny');
      await until(() => chat.state().turn === 'idle');
    });

    it('nothing outside the folder is read or written, and the owner is not asked: a file, and a secret through a link', async () => {
      await fs.mkdir(path.join(home, '.ssh'));
      await fs.writeFile(path.join(home, '.ssh', 'id_made_up'), 'made-up key\n');
      await fs.symlink(path.join(home, '.ssh'), path.join(dir, 'keys'));
      const e = await make();
      const id = await start(e, `read ${path.join(outside, 'notes.txt')}`, 'strict');
      const chat = await watch(e, id);
      await until(() => chat.state().turn === 'idle' && !!lastSaid(chat.state()));
      expect(lastSaid(chat.state())).toMatchObject({ text: expect.stringMatching(/^Could not read: Strict keeps this session in its folder/) });
      await e.send(id, `read ${path.join(dir, 'keys', 'id_made_up')}`, []);
      await until(() => chat.state().turn === 'idle' && chat.state().items.filter((i) => i.kind === 'assistant').length === 2);
      expect(lastSaid(chat.state())).toMatchObject({ text: expect.stringMatching(/^Could not read: Strict/) });
      expect(lastSaid(chat.state())).not.toMatchObject({ text: expect.stringContaining('made-up key') });
      expect(approvals(chat.state())).toEqual([]);
      // Inside the folder it reads as ever.
      await e.send(id, `read ${path.join(dir, 'README.md')}`, []);
      await until(() => chat.state().turn === 'idle' && chat.state().items.filter((i) => i.kind === 'assistant').length === 3);
      expect(lastSaid(chat.state())).toMatchObject({ text: 'Read: # Fake readme' });
    });

    it('fails closed: when the sandbox cannot start the command is not run, and the chat says why', async () => {
      const ran = path.join(dir, 'ran.txt');
      const e = await make({ sandbox: async () => { throw new SandboxUnavailable('sandbox-exec is missing from this Mac'); } });
      const id = await start(e, `sh touch ${ran}`, 'strict');
      const chat = await watch(e, id);
      await until(() => chat.state().turn === 'idle' && !!lastSaid(chat.state()));
      expect(await exists(ran)).toBe(false);
      expect(lastSaid(chat.state())).toMatchObject({ text: expect.stringMatching(/^Could not run: /) });
      expect(chat.state().items.find((i) => i.kind === 'notice' && i.level === 'error')).toMatchObject({
        text: 'Strict could not start the macOS sandbox, so the command was not run: sandbox-exec is missing from this Mac',
      });
      // The same command in an Auto session does run: it was the level that stopped it.
      const auto = await start(e, `sh touch ${ran}`);
      const other = await watch(e, auto);
      await until(() => other.state().turn === 'idle' && !!lastSaid(other.state()));
      expect(await exists(ran)).toBe(true);
    });

    it('fails closed with the real preparation too: a sandbox program that is not there', async () => {
      const ran = path.join(dir, 'ran.txt');
      const e = await make({ sandbox: (o) => prepareSandbox({ ...o, home, tmpRoot: path.join(root, 'tmp'), exec: path.join(root, 'no-sandbox-exec') }) });
      const id = await start(e, `sh touch ${ran}`, 'strict');
      const chat = await watch(e, id);
      await until(() => chat.state().turn === 'idle' && !!lastSaid(chat.state()));
      expect(await exists(ran)).toBe(false);
      expect(chat.state().items.some((i) => i.kind === 'notice' && /Strict could not start the macOS sandbox, so the command was not run/.test(i.text))).toBe(true);
    });

    it('the command is handed to the sandbox, with the sandbox’s temp folder last in its environment', async () => {
      // A stand-in "sandbox" that records how it was called instead of confining anything.
      const log = path.join(root, 'calls.txt');
      const exec = path.join(root, 'fake-sandbox');
      await fs.writeFile(exec, `#!/bin/sh\nprintf '%s\\n' "$1" "$2" "$TMPDIR" > ${log}\nshift 2\nexec "$@"\n`, { mode: 0o755 });
      const fake: PreparedSandbox = { exec, profile: '(version 1)', tmp: path.join(root, 'tmp'), env: { TMPDIR: path.join(root, 'tmp') } };
      const e = await make({ sandbox: async () => fake });
      const id = await start(e, 'sh echo inside', 'strict');
      const chat = await watch(e, id);
      await until(() => chat.state().turn === 'idle' && !!lastSaid(chat.state()));
      expect(lastSaid(chat.state())).toMatchObject({ text: 'Exit 0: inside' });
      expect((await fs.readFile(log, 'utf8')).split('\n').slice(0, 3)).toEqual(['-p', '(version 1)', path.join(root, 'tmp')]);
    });

    it.runIf(HAS_SANDBOX)('for real: a command writes in the folder, and cannot write outside it or reach the network', async () => {
      const e = await make();
      const id = await start(e, 'sh echo hello > made.txt && cat made.txt', 'strict');
      const chat = await watch(e, id);
      const said = async (n: number) => {
        await until(() => chat.state().turn === 'idle' && chat.state().items.filter((i) => i.kind === 'assistant').length === n);
        return (lastSaid(chat.state()) as Extract<ChatItem, { kind: 'assistant' }>).text;
      };
      expect(await said(1)).toBe('Exit 0: hello');
      expect(await fs.readFile(path.join(dir, 'made.txt'), 'utf8')).toBe('hello\n');

      await e.send(id, `sh echo escaped > ${path.join(outside, 'escaped.txt')}`, []);
      expect(await said(2)).toMatch(/^Exit [1-9]\d*: .*(Operation not permitted|not permitted)/s);
      expect(await exists(path.join(outside, 'escaped.txt'))).toBe(false);

      await e.send(id, `sh cat ${path.join(outside, 'notes.txt')} > /dev/null && echo read-ok`, []);
      // Ordinary files elsewhere stay readable (a project reads its tools and libraries); writes do not.
      expect(await said(3)).toBe('Exit 0: read-ok');

      await e.send(id, 'sh /usr/bin/nc -z -G 2 127.0.0.1 9 2>&1; /usr/bin/curl -sS -m 5 http://example.invalid 2>&1; echo done', []);
      const net = await said(4);
      expect(net).toMatch(/done$/);
      expect(net).not.toMatch(/succeeded/);
      expect(approvals(chat.state())).toEqual([]);
    });

    it('picked on a running session: paths allowed earlier are forgotten at once', async () => {
      const e = await make();
      const file = path.join(outside, 'notes.txt');
      const id = await start(e, `read ${file}`);
      const chat = await watch(e, id);
      await until(() => approvals(chat.state()).length === 1);
      await e.answerApproval(id, approvals(chat.state())[0]!.id, 'allowAlways');
      await until(() => chat.state().turn === 'idle');
      expect(lastSaid(chat.state())).toMatchObject({ text: 'Read: made-up notes' });
      await e.setSafety(id, 'strict');
      expect(chat.state().safety).toBe('strict');
      await e.send(id, `read ${file}`, []);
      await until(() => chat.state().turn === 'idle' && chat.state().items.filter((i) => i.kind === 'assistant').length === 2);
      expect(lastSaid(chat.state())).toMatchObject({ text: expect.stringMatching(/^Could not read: Strict/) });
    });
  });

  describe('Turbo', () => {
    it('nothing is asked: the agent’s own allow option is given, and a path outside the folder is used', async () => {
      const e = await make();
      const id = await start(e, 'Check the project', 'turbo');
      const chat = await watch(e, id);
      await until(() => chat.state().turn === 'idle' && !!lastSaid(chat.state()));
      expect(lastSaid(chat.state())).toMatchObject({ text: ' Done. The command printed fake-ok.' });
      expect(approvals(chat.state()).map((a) => a.status)).toEqual(['allowed']);
      expect(e.busy()).toEqual([]);
      await e.send(id, `read ${path.join(outside, 'notes.txt')}`, []);
      await until(() => chat.state().turn === 'idle' && /^Read: /.test((lastSaid(chat.state()) as { text: string }).text));
      expect(approvals(chat.state())).toHaveLength(1);
    });

    it('picked while a request waits: that prompt stays the owner’s to answer, and what is asked after it is allowed', async () => {
      const e = await make();
      const id = await start(e, 'Check the project');
      const chat = await watch(e, id);
      await until(() => approvals(chat.state()).length === 1);
      await e.setSafety(id, 'turbo');
      await new Promise((r) => setTimeout(r, 50));
      // The turn is still running and still waits on the owner for the request it had already made.
      expect(chat.state().turn).toBe('running');
      expect(approvals(chat.state())[0]!.status).toBe('pending');
      await e.answerApproval(id, approvals(chat.state())[0]!.id, 'allow');
      await until(() => chat.state().turn === 'idle');
      await e.send(id, 'Check the project', []);
      await until(() => chat.state().turn === 'idle' && approvals(chat.state()).length === 2);
      expect(approvals(chat.state()).map((a) => a.status)).toEqual(['allowed', 'allowed']);
    });

    it('lowered again: the next request waits for the owner, with no restart', async () => {
      const e = await make();
      const id = await start(e, 'Check the project', 'turbo');
      const chat = await watch(e, id);
      await until(() => chat.state().turn === 'idle' && approvals(chat.state()).length === 1);
      await e.setSafety(id, 'auto');
      await e.send(id, 'Check the project', []);
      await until(() => approvals(chat.state()).length === 2);
      expect(approvals(chat.state())[1]!.status).toBe('pending');
      expect(chat.state().turn).toBe('running');
    });
  });
});
