// `node --import tsx scripts/probe-browser-tools.ts [claude] [codex]`: a live check that real
// sessions get the browser tools (server/browser, docs/browser.md) and can call them, outside the
// app. For each provider named (both by default) it starts one session in a throwaway folder
// through the app's own engine, with the tools offered as the app offers them (in-process for
// Claude, `nc` to a socket for Codex), asks it to open a local fixture page and report its
// heading, answers the provider's own approval prompts for these tools with yes and everything
// else with no, and prints the tool calls and the answer. The browser is the tests' copy
// (server/browser/testBrowser.ts). It removes the one session or thread it created.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ChatState, ChatUpdate } from '../shared/chat.ts';
import { findCodex } from '../electron/paths.ts';
import { BrowserDesk } from '../server/browser/desk.ts';
import { playwrightLoader } from '../server/browser/driver.ts';
import { BrowserInstaller } from '../server/browser/install.ts';
import { BrowserMcpHub } from '../server/browser/mcp.ts';
import { fixtureSite, TEST_BROWSER_DIR, testBrowserReady } from '../server/browser/testBrowser.ts';
import { applyUpdate } from '../server/engines/chatLog.ts';
import { ClaudeEngine } from '../server/engines/claude/engine.ts';
import { CodexEngine } from '../server/engines/codex/engine.ts';
import { CodexServer, defaultSpawn } from '../server/engines/codex/server.ts';
import type { ChatEngine } from '../server/engines/engine.ts';

const TIMEOUT_MS = 240_000;
const which = process.argv.slice(2).filter((a) => a === 'claude' || a === 'codex');
const providers = (which.length > 0 ? which : ['codex', 'claude']) as ('claude' | 'codex')[];

if (!testBrowserReady()) {
  console.log(`The tests' browser is not in ${TEST_BROWSER_DIR}: run \`npx playwright test e2e/browser.spec.ts\` once (it downloads it).`);
  process.exit(1);
}

const site = await fixtureSite();
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-probe-browser-'));
const cwd = path.join(scratch, 'work');
fs.mkdirSync(cwd, { recursive: true });
const calls: string[] = [];
const desk = new BrowserDesk({
  installer: new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }),
  playwright: playwrightLoader(TEST_BROWSER_DIR),
  host: {
    artifactsDir: (cardId) => path.join(scratch, 'artifacts', cardId.replace(/[^A-Za-z0-9_-]/g, '_')),
    artifactsChanged: () => {}, safety: () => 'auto', taskText: () => '', sessionName: () => 'Probe',
    ask: async (_id, ask) => { console.log('  desk asked the owner:', ask.title); return 'deny'; },
  },
});
const call = desk.call.bind(desk);
desk.call = (key, name, args) => {
  calls.push(`${key.provider}:${key.cardId.slice(0, 14)} ${name}(${JSON.stringify(args).slice(0, 90)})`);
  return call(key, name, args);
};
const hub = new BrowserMcpHub(desk, 'probe');

const prompt = `Use the canvas_browser tools. Call browser_open with url ${site.url()} , then browser_read with mode "text". Reply with only the text of the page's first heading and nothing else. Do not use any other tool.`;

async function until(what: string, cond: () => boolean): Promise<void> {
  const end = Date.now() + TIMEOUT_MS;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((r) => setTimeout(r, 150));
  }
}

async function run(provider: 'claude' | 'codex', engine: ChatEngine, mode: string): Promise<string> {
  console.log(`\n== ${provider} ==`);
  const before = calls.length;
  const id = await engine.start({ provider, cwd, model: null, effort: null, mode, text: prompt, images: [] } as Parameters<ChatEngine['start']>[0]);
  let state: ChatState | null = null;
  let sawRunning = false;
  const asked: string[] = [];
  const emit = (u: ChatUpdate): void => {
    if (!state) return;
    state = applyUpdate(state, u);
    sawRunning ||= state.turn === 'running';
    for (const i of state.items) {
      if (i.kind !== 'approval' || i.status !== 'pending') continue;
      const about = JSON.stringify(i).slice(0, 400);
      const ours = /canvas_browser|browser_open|browser_read/.test(about);
      if (!asked.includes(i.id)) { asked.push(i.id); console.log(`  the provider asked (${ours ? 'allowed' : 'denied'}):`, about.slice(0, 220)); }
      void engine.answerApproval(id, i.id, ours ? 'allow' : 'deny').catch(() => {});
    }
  };
  state = await engine.open(id, emit);
  sawRunning ||= state.turn === 'running';
  await until(`${provider} turn idle`, () => state!.turn === 'idle' && (sawRunning || state!.items.some((i) => i.kind === 'assistant')));
  await new Promise((r) => setTimeout(r, 800));
  const answers = state.items.flatMap((i) => (i.kind === 'assistant' ? [i.text] : []));
  const notices = state.items.flatMap((i) => (i.kind === 'notice' ? [`${i.level}: ${i.text}`] : []));
  console.log('  session:', id, '| items:', state.items.map((i) => i.kind).join(', '));
  if (notices.length > 0) console.log('  notices:', notices);
  console.log('  tool calls that reached the desk:', calls.slice(before));
  console.log('  answer:', JSON.stringify(answers.at(-1) ?? null));
  const ok = calls.slice(before).some((c) => c.includes('browser_open')) && /hello/i.test(answers.at(-1) ?? '');
  console.log(`  ${ok ? 'PASS' : 'FAIL'}: ${provider} ${ok ? 'opened the page through the tools and read its heading' : 'did not get there'}`);
  engine.close(id);
  return id;
}

/** The engine never archives; this probe cleans up the one thread it created. */
async function archive(codexPath: string, threadId: string): Promise<void> {
  const server = new CodexServer({ codexPath, spawn: defaultSpawn, setup: () => {}, onExit: () => {} });
  try {
    await (await server.client()).request('thread/archive', { threadId });
    console.log('  archived the probe thread');
  } catch (err) {
    console.log(`  the probe thread ${threadId} was not archived:`, err instanceof Error ? err.message : err);
  } finally {
    await server.stop();
  }
}

let failed = false;
try {
  const leftover = process.argv.find((a) => a.startsWith('--archive='))?.slice('--archive='.length);
  if (leftover) { const p = await findCodex(); if (p) await archive(p, leftover); }
  else {
  if (providers.includes('codex')) {
    const codexPath = await findCodex();
    if (!codexPath) console.log('codex: not installed, skipped');
    else {
      const engine = new CodexEngine({ codexPath, sessionTools: hub.offer() });
      try {
        const id = await run('codex', engine, 'read-only');
        await new Promise((r) => setTimeout(r, 500));
        await engine.stop();
        await archive(codexPath, id);
      } catch (err) { failed = true; console.log('  codex failed:', err); await engine.stop().catch(() => {}); }
    }
  }
  if (providers.includes('claude')) {
    const claudeHome = process.env.CLAUDE_HOME || path.join(os.homedir(), '.claude');
    const engine = new ClaudeEngine({ claudeHome, sessionTools: hub.offer() });
    try {
      const id = await run('claude', engine, 'default');
      await engine.stop();
      // Its transcript, and only its own: the probe's folder is gone, so nothing would resume it.
      const projects = path.join(claudeHome, 'projects');
      for (const dir of fs.readdirSync(projects)) {
        const file = path.join(projects, dir, `${id}.jsonl`);
        if (fs.existsSync(file)) { fs.rmSync(file); console.log('  removed the probe transcript'); if (fs.readdirSync(path.join(projects, dir)).length === 0) fs.rmdirSync(path.join(projects, dir)); }
      }
    } catch (err) { failed = true; console.log('  claude failed:', err); await engine.stop().catch(() => {}); }
  }
  }
} finally {
  hub.close();
  await desk.shutdown();
  await site.close();
  fs.rmSync(scratch, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
