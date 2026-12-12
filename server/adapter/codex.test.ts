import { CodexTurnLedger } from '../engines/codex/turnLedger.ts';
import { Store } from '../store.ts';
import { ReplyTracker } from '../state.ts';
import type { Engine } from '../engines/engine.ts';
import { finished } from '../runs/evaluate.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { CodexReader, recentCodexCompletions } from './codex.ts';

const NOW = 1795000000000;
const MIN = 60_000;

interface Row { id: string; updatedAt: number; archived?: number; source?: string; threadSource?: string | null }

/** A ~/.codex with the two databases the reader opens, shaped like codex 0.154.0's. */
interface Item { threadId: string; ordinal: number; type: string; json: unknown }

function codexHome(rows: Row[], turns: { threadId: string; status: string; startedAt: number }[] = [], items: Item[] = []): string {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-home-'));
  const state = new DatabaseSync(path.join(home, 'state_5.sqlite'));
  state.exec(`CREATE TABLE threads (
    id TEXT PRIMARY KEY, rollout_path TEXT, created_at INTEGER, updated_at INTEGER, created_at_ms INTEGER, updated_at_ms INTEGER,
    source TEXT, thread_source TEXT, cwd TEXT, title TEXT, name TEXT, preview TEXT, archived INTEGER, git_branch TEXT,
    has_user_event INTEGER, model TEXT)`);
  const insert = state.prepare(`INSERT INTO threads VALUES (?, '', ?, ?, ?, ?, ?, ?, '/work/demo', ?, NULL, ?, ?, 'main', 1, 'demo-mini')`);
  for (const r of rows) {
    insert.run(r.id, Math.floor(r.updatedAt / 1000), Math.floor(r.updatedAt / 1000), r.updatedAt, r.updatedAt,
      r.source ?? 'vscode', r.threadSource ?? 'user', `Thread ${r.id}`, `Prompt ${r.id}`, r.archived ?? 0);
  }
  state.close();
  const history = new DatabaseSync(path.join(home, 'thread_history_1.sqlite'));
  history.exec(`CREATE TABLE thread_turns (thread_id TEXT, rollout_ordinal INTEGER, status TEXT, started_at INTEGER, completed_at INTEGER);
    CREATE TABLE thread_items (thread_id TEXT, rollout_ordinal INTEGER, item_type TEXT, item_json TEXT)`);
  const turn = history.prepare('INSERT INTO thread_turns VALUES (?, 1, ?, ?, NULL)');
  for (const t of turns) turn.run(t.threadId, t.status, t.startedAt);
  const item = history.prepare('INSERT INTO thread_items VALUES (?, ?, ?, ?)');
  for (const i of items) item.run(i.threadId, i.ordinal, i.type, JSON.stringify(i.json));
  history.close();
  return home;
}

const homes: string[] = [];
const make = (...args: Parameters<typeof codexHome>) => {
  const home = codexHome(...args);
  homes.push(home);
  return home;
};
afterEach(() => {
  for (const h of homes.splice(0)) fs.rmSync(h, { recursive: true, force: true });
});

describe('CodexReader', () => {
  it('reconciles the recorded worker and exact provider turn through repeated cold starts', async () => {
    const home = make([{ id: 'worker', updatedAt: NOW }], [], [
      { threadId: 'worker', ordinal: 2, type: 'agentMessage', json: { phase: 'commentary', text: 'Still checking' } },
    ]);
    const database = new DatabaseSync(path.join(home, 'thread_history_1.sqlite'));
    database.exec('ALTER TABLE thread_turns ADD COLUMN turn_id TEXT');
    const add = database.prepare('INSERT INTO thread_turns VALUES (?, ?, ?, ?, ?, ?)');
    const at = Date.now();
    add.run('worker', 1, 'completed', at / 1000 - 60, at / 1000 - 50, 'previous');
    const receipts = path.join(home, 'worker.sqlite');
    let alive = true;
    let born = at - 15_000;
    const start = () => {
      const ledger = new CodexTurnLedger(receipts, {
        pidAlive: () => alive,
        startTimes: async pids => new Map(pids.map(pid => [pid, new Date(born).toISOString()])),
      });
      const engine = { turnLedger: ledger, owned: () => new Set(), busy: () => [], releasing: () => new Set(), lost() {} } as unknown as Engine;
      const store = new Store({ claudeHome: home, codexHome: home, minGapMs: 0, engines: { codex: engine },
        layout: { version: 1, zones: [], assignments: {} }, replies: new ReplyTracker() });
      return { ledger, store };
    };
    let { ledger, store } = start();
    const view = async () => { await store.poll(); return store.snapshot().sessions[0]!; };
    const reopen = async () => { await store.stop(); ledger.close(); ({ ledger, store } = start()); };
    try {
      ledger.started('worker', 'one', 42, at);
      expect(await view()).toMatchObject({ state: 'unknown' }); // still hydrating last turn
      add.run('worker', 2, 'inProgress', Math.floor(at / 1000), null, 'one');
      await reopen();
      expect(await view()).toMatchObject({ state: 'working' }); // the worker survived the window/host
      born = at + 10_000; // no shutdown hook, and the OS has reused the old PID
      await reopen();
      const interrupted = await view();
      expect(interrupted).toMatchObject({ need: 'interrupted', interruption: { kind: 'killed' } });
      expect(finished(interrupted)).toBe(false);
      store.markSeen(['codex:worker']);
      database.exec("UPDATE thread_turns SET status='interrupted' WHERE turn_id='one'");
      await reopen();
      expect((await view()).interruption).toEqual(interrupted.interruption);
      database.exec("UPDATE thread_turns SET status='completed' WHERE turn_id='one'");
      expect((await view()).interruption).toBeUndefined();
      ledger.started('worker', 'two', 43, at + 1000);
      born = at;
      add.run('worker', 3, 'inProgress', Math.floor(at / 1000) + 1, null, 'two');
      ledger.lost('worker', 'one', interrupted.interruption!); // delayed event for the previous turn
      expect((await view()).state).toBe('working');
      ledger.stopRequested('worker', 'two', true);
      database.exec("UPDATE thread_turns SET status='interrupted' WHERE turn_id='two'");
      await reopen();
      expect(await view()).toMatchObject({ state: 'idle', rawStatus: 'interrupted', stopped: true });
      expect((await view()).interruption).toBeUndefined();
      ledger.started('worker', 'three', 44, at + 2000);
      add.run('worker', 4, 'inProgress', Math.floor(at / 1000) + 2, null, 'three');
      alive = false;
      await reopen();
      expect((await view()).need).toBe('interrupted');
    } finally { await store.stop(); ledger.close(); database.close(); }
  });
  it('uses the timestamp of the last user item even after later tool activity', async () => {
    const home = make([{ id: 'chat', updatedAt: NOW }], [{ threadId: 'chat', status: 'completed', startedAt: NOW / 1000 }]);
    const history = new DatabaseSync(path.join(home, 'thread_history_1.sqlite'));
    try {
      history.exec('ALTER TABLE thread_items ADD COLUMN created_at_ms INTEGER');
      const insert = history.prepare('INSERT INTO thread_items VALUES (?, ?, ?, ?, ?)');
      insert.run('chat', 1, 'userMessage', JSON.stringify({ content: [{ type: 'text', text: 'Hello' }] }), NOW - MIN);
      insert.run('chat', 2, 'commandExecution', '{}', NOW);
      expect((await new CodexReader(home).read(NOW))[0]?.lastPromptAt).toBe(NOW - MIN);
    } finally { history.close(); }
  });

  it('refreshes a projected conversation as soon as its history advances independently of the state index', async () => {
    const home = make([{ id: 'run', updatedAt: NOW }], [{ threadId: 'run', status: 'inProgress', startedAt: NOW / 1000 }]);
    const history = new DatabaseSync(path.join(home, 'thread_history_1.sqlite'));
    try {
      history.exec(`CREATE TABLE thread_history_projection_state (thread_id TEXT PRIMARY KEY, next_rollout_ordinal INTEGER, next_rollout_byte_offset INTEGER);
        INSERT INTO thread_history_projection_state VALUES ('run', 1, 40)`);
      const reader = new CodexReader(home);
      expect((await reader.read(NOW))[0]?.state).toBe('working');
      history.exec("UPDATE thread_turns SET status = 'interrupted'");
      expect((await reader.read(NOW + 1))[0]).toMatchObject({ state: 'idle', stopped: true });
      history.exec(`UPDATE thread_turns SET status = 'completed';
        UPDATE thread_history_projection_state SET next_rollout_byte_offset = 80`);
      expect((await reader.read(NOW + 1))[0]?.state).toBe('idle');
    } finally { history.close(); }
  });

  it('lists the 40 most recent unarchived user threads', async () => {
    const rows: Row[] = Array.from({ length: 45 }, (_, n) => ({ id: `t${String(n).padStart(2, '0')}`, updatedAt: NOW - n * MIN }));
    rows.push({ id: 'subagent', updatedAt: NOW, threadSource: 'subagent' }, { id: 'exec', updatedAt: NOW, source: 'exec' });
    const views = await new CodexReader(make(rows)).read(NOW);
    expect(views.map((v) => v.hostId)).toEqual(rows.slice(0, 40).map((r) => r.id));
    expect(views[0]).toMatchObject({ id: 'codex:t00', provider: 'codex', name: 'Thread t00', cwd: '/work/demo', branch: 'main', model: 'demo-mini' });
  });

  it('capitalizes prompt titles on cards and in activity without changing explicit names or messages', async () => {
    const home = make([{ id: 'auto', updatedAt: NOW }, { id: 'named', updatedAt: NOW - 1 }]);
    const db = new DatabaseSync(path.join(home, 'state_5.sqlite'));
    const history = new DatabaseSync(path.join(home, 'thread_history_1.sqlite'));
    try {
      db.exec(`UPDATE threads SET title = 'review the API', preview = 'review the API';
        UPDATE threads SET name = 'review the API' WHERE id = 'named'`);
      history.exec(`INSERT INTO thread_turns VALUES ('auto', 1, 'completed', 1, 2)`);
    } finally { db.close(); history.close(); }
    const views = await new CodexReader(home).read(NOW);
    expect(views.map(({ name, lastPrompt }) => ({ name, lastPrompt }))).toEqual([
      { name: 'Review the API', lastPrompt: 'review the API' },
      { name: 'review the API', lastPrompt: 'review the API' },
    ]);
    expect(await recentCodexCompletions(home, 10)).toMatchObject([{ name: 'Review the API' }]);
  });

  it('uses the original naming fields for older Codex databases', async () => {
    const home = make([{ id: 'auto', updatedAt: NOW }, { id: 'named', updatedAt: NOW - 1 }]);
    const db = new DatabaseSync(path.join(home, 'state_5.sqlite'));
    try {
      db.exec(`ALTER TABLE threads DROP COLUMN name;
        ALTER TABLE threads RENAME COLUMN preview TO first_user_message;
        UPDATE threads SET title = 'écrire sur l’API', first_user_message = 'écrire sur l’API';
        UPDATE threads SET title = 'api notes' WHERE id = 'named'`);
    } finally { db.close(); }
    expect((await new CodexReader(home).read(NOW)).map(v => v.name)).toEqual(['Écrire sur l’API', 'api notes']);
  });

  it('merges legacy timestamps into indexed recent threads before applying the limit', async () => {
    const rows = Array.from({ length: 50 }, (_, i) => ({ id: `t${i}`, updatedAt: NOW - i * MIN }));
    const home = make(rows);
    const db = new DatabaseSync(path.join(home, 'state_5.sqlite'));
    db.exec(`UPDATE threads SET updated_at_ms = NULL WHERE id IN ('t1', 't41');
      CREATE INDEX idx_threads_updated_at_ms ON threads(updated_at_ms DESC, id DESC)`);
    db.close();
    expect((await new CodexReader(home).read(NOW)).map(v => v.hostId)).toEqual(rows.slice(0, 40).map(r => r.id));
  });

  it('backfills previous completions of a busy chat in time order and skips archived chats', async () => {
    const home = make([{ id: 'chat', updatedAt: NOW }, { id: 'archived', updatedAt: NOW, archived: 1 }]);
    const db = new DatabaseSync(path.join(home, 'thread_history_1.sqlite'));
    try {
      db.exec(`INSERT INTO thread_turns VALUES ('chat',1,'completed',1,2), ('chat',2,'failed',3,4),
        ('chat',3,'completed',5,6), ('chat',4,'inProgress',7,NULL), ('archived',1,'completed',4,5)`);
    } finally { db.close(); }
    expect((await recentCodexCompletions(home, 10)).map(e => [e.sessionId, e.at])).toEqual([['codex:chat', 6000], ['codex:chat', 2000]]);
  });

  it('in-progress turn written in the last 15 minutes is working', async () => {
    const home = make(
      [{ id: 'fresh', updatedAt: NOW - 5 * MIN }, { id: 'stale', updatedAt: NOW - 20 * MIN }, { id: 'done', updatedAt: NOW - MIN }],
      [
        { threadId: 'fresh', status: 'inProgress', startedAt: (NOW - 6 * MIN) / 1000 },
        { threadId: 'stale', status: 'inProgress', startedAt: (NOW - 21 * MIN) / 1000 },
        { threadId: 'done', status: 'completed', startedAt: (NOW - 2 * MIN) / 1000 },
      ],
    );
    const state = Object.fromEntries((await new CodexReader(home).read(NOW)).map((v) => [v.hostId, v.state]));
    expect(state).toEqual({ fresh: 'working', stale: 'unknown', done: 'idle' });
  });

  it('reads the last rollout on a cold start before calling an unclosed index row working or cut off', async () => {
    const start = NOW - 30 * MIN;
    const rows = ['ended', 'stopped', 'abandoned', 'running'].map(id => ({ id, updatedAt: NOW }));
    const home = make(rows, rows.map(({ id }) => ({ threadId: id, status: 'inProgress', startedAt: start / 1000 })));
    const state = new DatabaseSync(path.join(home, 'state_5.sqlite'));
    try {
      for (const { id } of rows) {
        const file = path.join(home, id + '.jsonl');
        const line = (type: string, at: number) => JSON.stringify({ type: 'event_msg', timestamp: new Date(at).toISOString(), payload: { type } });
        const records = [line('task_started', start)];
        if (id === 'ended') records.push(line('task_complete', start + MIN));
        if (id === 'stopped') records.push(line('turn_aborted', start + MIN));
        fs.writeFileSync(file, records.join('\n'));
        const written = (id === 'running' ? NOW : start + MIN) / 1000;
        fs.utimesSync(file, written, written);
        state.prepare('UPDATE threads SET rollout_path = ? WHERE id = ?').run(file, id);
      }
    } finally { state.close(); }
    const views = Object.fromEntries((await new CodexReader(home).read(NOW)).map(v => [v.hostId, v]));
    expect(views.ended).toMatchObject({ state: 'idle', rawStatus: 'completed' });
    expect(views.stopped).toMatchObject({ state: 'idle', rawStatus: 'interrupted' });
    expect(views.abandoned?.state).toBe('unknown');
    expect(views.abandoned?.interruption).toBeUndefined(); // no worker identity or terminal event
    expect(views.running).toMatchObject({ state: 'working', need: null });
  });

  it('honors a stop in the indexed start second only when it belongs to that turn', async () => {
    const ids = ['current', 'previous'];
    const home = make(ids.map(id => ({ id, updatedAt: NOW })), ids.map(threadId => ({ threadId, status: 'inProgress', startedAt: NOW / 1000 })));
    const history = new DatabaseSync(path.join(home, 'thread_history_1.sqlite'));
    const state = new DatabaseSync(path.join(home, 'state_5.sqlite'));
    try {
      history.exec("ALTER TABLE thread_turns ADD COLUMN turn_id TEXT; UPDATE thread_turns SET turn_id = 'latest'");
      for (const id of ids) {
        const file = path.join(home, id + '.jsonl');
        fs.writeFileSync(file, JSON.stringify({ type: 'event_msg', timestamp: new Date(NOW + 200).toISOString(),
          payload: { type: 'turn_aborted', turn_id: id === 'current' ? 'latest' : 'older' } }));
        fs.utimesSync(file, NOW / 1000 + 0.2, NOW / 1000 + 0.2);
        state.prepare('UPDATE threads SET rollout_path = ? WHERE id = ?').run(file, id);
      }
    } finally { state.close(); history.close(); }
    const views = Object.fromEntries((await new CodexReader(home).read(NOW + 300)).map(v => [v.hostId, v]));
    expect(views.current).toMatchObject({ state: 'idle', rawStatus: 'interrupted' });
    expect(views.previous).toMatchObject({ state: 'working', need: null });
  });

  it('keeps unresolved questions after completion, but a stop or failure ends the prompt', async () => {
    const statuses = ['completed', 'interrupted', 'failed'];
    const home = make(statuses.map(id => ({ id, updatedAt: NOW })), statuses.map(status => ({ threadId: status, status, startedAt: NOW / 1000 })),
      statuses.map(threadId => ({ threadId, type: 'agentMessage', ordinal: 2, json: { questions: [{ title: 'Which option?' }] } })));
    const views = Object.fromEntries((await new CodexReader(home).read(NOW)).map(v => [v.hostId, v]));
    expect(views.completed).toMatchObject({ state: 'needs_you', need: 'question' });
    expect(views.interrupted).toMatchObject({ state: 'idle', need: null });
    expect(views.failed).toMatchObject({ need: null, interruption: { kind: 'error' } });
  });

  it('shows the last two tool calls since the user prompt in run order', async () => {
    const item = (ordinal: number, type: string, json: unknown) => ({ threadId: 'run', ordinal, type, json });
    const home = make([{ id: 'run', updatedAt: NOW }], [{ threadId: 'run', status: 'inProgress', startedAt: NOW / 1000 }], [
      item(1, 'commandExecution', { command: 'old', status: 'completed' }),
      item(2, 'userMessage', { content: [] }),
      item(3, 'fileChange', { status: 'completed', changes: [{ path: 'src/view.ts' }] }),
      item(4, 'commandExecution', { status: 'failed', command: "/bin/zsh -lc 'npm test'", durationMs: 3200 }),
    ]);
    expect((await new CodexReader(home).read(NOW))[0]?.recentSteps).toEqual([
      { kind: 'edit', label: 'Edit view.ts', path: 'src/view.ts', status: 'done' },
      { kind: 'command', label: 'npm test', status: 'failed', durationMs: 3200 },
    ]);
  });

  it('reads what the last finished turn amounts to from its final answer and every step of it', async () => {
    const item = (threadId: string, ordinal: number, type: string, json: unknown): Item => ({ threadId, ordinal, type, json });
    const done = (threadId: string) => ({ threadId, status: 'completed', startedAt: (NOW - 5 * MIN) / 1000 });
    const home = make([{ id: 'fix', updatedAt: NOW - 3 * MIN }, { id: 'plan', updatedAt: NOW - 3 * MIN }, { id: 'said', updatedAt: NOW - 3 * MIN }],
      [done('fix'), done('plan'), done('said')], [
        // An earlier turn's answer is not this turn's.
        item('fix', 1, 'agentMessage', { phase: 'final_answer', text: 'Outcome: Planned only\nThe plan.' }),
        item('fix', 2, 'userMessage', { content: [] }),
        item('fix', 3, 'fileChange', { status: 'completed', changes: [{ path: 'src/zones.ts' }] }),
        item('fix', 4, 'commandExecution', { status: 'completed', command: "/bin/zsh -lc 'npm test'", exitCode: 0 }),
        item('fix', 5, 'commandExecution', { status: 'completed', command: "/bin/zsh -lc 'git push origin feat/zones'", exitCode: 0 }),
        item('fix', 6, 'agentMessage', { phase: 'final_answer', text: 'Fixed the zones.' }),
        item('plan', 1, 'userMessage', { content: [] }),
        item('plan', 2, 'commandExecution', { status: 'completed', command: 'rg zones', exitCode: 0 }),
        item('plan', 3, 'agentMessage', { phase: 'final_answer', text: 'Proposal: key zones by git root. Want me to build it?' }),
        item('said', 1, 'userMessage', { content: [] }),
        item('said', 2, 'fileChange', { status: 'completed', changes: [{ path: 'a.ts' }] }),
        item('said', 3, 'commandExecution', { status: 'failed', command: 'npm test', exitCode: 1 }),
        item('said', 4, 'agentMessage', { phase: 'final_answer', text: 'Outcome: Changed · verified · merged to main\nDone.' }),
      ]);
    const outcome = Object.fromEntries((await new CodexReader(home).read(NOW)).map((v) => [v.hostId, v.outcome]));
    expect(outcome.fix).toEqual({ kind: 'verified', where: { at: 'branch', branch: 'feat/zones' }, declared: false });
    expect(outcome.plan).toEqual({ kind: 'planned', declared: false });
    expect(outcome.said).toMatchObject({ kind: 'unverified', where: { at: 'main' }, declared: true });
  });

  it('a finished turn whose final answer leaves a Question block needs you (question); a suggestion alone does not', async () => {
    const item = (threadId: string, ordinal: number, type: string, json: unknown): Item => ({ threadId, ordinal, type, json });
    const done = (threadId: string) => ({ threadId, status: 'completed', startedAt: (NOW - 5 * MIN) / 1000 });
    const home = make([{ id: 'asks', updatedAt: NOW - 3 * MIN }, { id: 'tips', updatedAt: NOW - 3 * MIN }], [done('asks'), done('tips')], [
      item('asks', 1, 'userMessage', { content: [] }),
      item('asks', 2, 'agentMessage', { phase: 'final_answer',
        text: 'Outcome: Answer only\n\nThe docs are current.\n\nQuestion: Merge `base-army` into main?\n\nSuggestion: try venue 7.' }),
      item('tips', 1, 'userMessage', { content: [] }),
      item('tips', 2, 'agentMessage', { phase: 'final_answer', text: 'Done.\n\nSuggestion: try venue 7.' }),
    ]);
    const views = Object.fromEntries((await new CodexReader(home).read(NOW)).map((v) => [v.hostId, v]));
    expect(views.asks).toMatchObject({ state: 'needs_you', need: 'question', askedInAnswer: true, activity: 'Merge `base-army` into main?', outcome: { kind: 'answer' } });
    expect(views.tips?.need).not.toBe('question');
    expect(views.tips?.askedInAnswer).toBeUndefined();
  });

  it('keeps a running session outside the forty recent cards when its rollout is still fresh', async () => {
    const rows = Array.from({ length: 45 }, (_, n) => ({ id: `t${n}`, updatedAt: NOW - n * 1000 }));
    const home = make(rows, [{ threadId: 't44', status: 'inProgress', startedAt: NOW / 1000 - 60 }], [
      { threadId: 't44', ordinal: 1, type: 'agentMessage', json: { phase: 'commentary', text: 'Starting the app' } },
    ]);
    expect(await new CodexReader(home).read(NOW)).toContainEqual(expect.objectContaining({ hostId: 't44', state: 'working', activity: 'Starting the app' }));
  });

  it('archived threads are skipped', async () => {
    const home = make([{ id: 'kept', updatedAt: NOW }, { id: 'archived', updatedAt: NOW + 1, archived: 1 }]);
    expect((await new CodexReader(home).read(NOW)).map((v) => v.hostId)).toEqual(['kept']);
  });

  it("an unanswered question Codex asked (its async questions) makes the card \"Needs you\", even while the turn runs on", async () => {
    const asked = (threadId: string, ordinal: number): Item => ({
      threadId, ordinal, type: 'agentMessage',
      json: { type: 'agentMessage', text: 'Which pass?', phase: 'final_answer', delivery: 'async',
        questions: [{ title: 'Should the pass include boosts?', options: ['Yes', 'No'] }] },
    });
    const said = (threadId: string, ordinal: number, text: string): Item => ({
      threadId, ordinal, type: 'userMessage', json: { type: 'userMessage', content: [{ type: 'text', text }] },
    });
    const home = make(
      [{ id: 'asking', updatedAt: NOW - MIN }, { id: 'answered', updatedAt: NOW - MIN }, { id: 'plain', updatedAt: NOW - MIN }],
      [
        { threadId: 'asking', status: 'inProgress', startedAt: (NOW - 2 * MIN) / 1000 },
        { threadId: 'answered', status: 'inProgress', startedAt: (NOW - 2 * MIN) / 1000 },
        { threadId: 'plain', status: 'inProgress', startedAt: (NOW - 2 * MIN) / 1000 },
      ],
      [
        said('asking', 1, 'go'), asked('asking', 5),
        said('answered', 1, 'go'), asked('answered', 5), said('answered', 9, '<send_user_message_question_reply>[]</send_user_message_question_reply>'),
        said('plain', 1, 'go'),
      ],
    );
    const views = Object.fromEntries((await new CodexReader(home).read(NOW)).map((v) => [v.hostId, v]));
    expect(views.asking).toMatchObject({ state: 'needs_you', need: 'question', activity: 'Should the pass include boosts?' });
    expect(views.answered).toMatchObject({ state: 'working', need: null });
    expect(views.plain).toMatchObject({ state: 'working', need: null });
  });

  it('a question in a rollout without a history row also needs you, until a user message follows', async () => {
    const home = make([{ id: 'r1', updatedAt: NOW - MIN }, { id: 'r2', updatedAt: NOW - MIN }]);
    const db = new DatabaseSync(path.join(home, 'state_5.sqlite'));
    const line = (payload: unknown) => JSON.stringify({ timestamp: new Date(NOW - MIN).toISOString(), type: 'event_msg', payload });
    const question = line({ type: 'item_completed', item: { type: 'AgentMessage', phase: 'final_answer', delivery: 'async',
      questions: [{ title: 'Keep the pass?', options: ['Yes', 'No'] }] } });
    const start = [line({ type: 'task_started' }), line({ type: 'user_message', message: 'go' }), question];
    for (const [id, lines] of [['r1', start], ['r2', [...start, line({ type: 'user_message', message: 'Yes' })]]] as const) {
      const file = path.join(home, `${id}.jsonl`);
      fs.writeFileSync(file, lines.join('\n') + '\n');
      db.prepare('UPDATE threads SET rollout_path = ? WHERE id = ?').run(file, id);
    }
    db.close();
    const views = Object.fromEntries((await new CodexReader(home).read(NOW)).map((v) => [v.hostId, v]));
    expect(views.r1).toMatchObject({ state: 'needs_you', need: 'question', activity: 'Keep the pass?' });
    expect(views.r2).toMatchObject({ state: 'working', need: null });
  });
  it('a prompt with attached files shows without the files block', async () => {
    const home = make([{ id: 'r1', updatedAt: NOW - MIN }]);
    const db = new DatabaseSync(path.join(home, 'state_5.sqlite'));
    const line = (payload: unknown) => JSON.stringify({ timestamp: new Date(NOW - MIN).toISOString(), type: 'event_msg', payload });
    const said = '# Files mentioned by the user:\n\n## report.pdf: /Users/me/report.pdf\n\n## My request:\nSummarise it';
    const file = path.join(home, 'r1.jsonl');
    fs.writeFileSync(file, [line({ type: 'task_started' }), line({ type: 'user_message', message: said })].join('\n') + '\n');
    db.prepare('UPDATE threads SET rollout_path = ?, preview = ? WHERE id = ?').run(file, said, 'r1');
    db.close();
    const [view] = await new CodexReader(home).read(NOW);
    expect(view).toMatchObject({ lastPrompt: 'Summarise it' });
  });
});

it('keeps the card waiting on the remaining IDs after a partial async question reply', async () => {
  const home = make([{ id: 'partial', updatedAt: NOW - MIN }], [
    { threadId: 'partial', status: 'inProgress', startedAt: (NOW - MIN) / 1000 },
  ], [
    { threadId: 'partial', ordinal: 1, type: 'agentMessage', json: { type: 'agentMessage', id: 'ask',
      text: 'Choose', questions: ['Layout?', 'Theme?', 'Size?'].map(title => ({ title })), phase: 'commentary' } },
    { threadId: 'partial', ordinal: 2, type: 'userMessage', json: { type: 'userMessage', content: [{ type: 'text',
      text: '<send_user_message_question_reply>\n' + JSON.stringify([{ questionItemId: JSON.stringify(['request_user_input_async', 'ask', 0]),
        question: 'Layout?', answer: 'Compact' }]) + '\n</send_user_message_question_reply>' }] } },
  ]);
  expect((await new CodexReader(home).read(NOW))[0]).toMatchObject({ need: 'question', activity: 'Theme?', lastPrompt: 'Compact' });
});
