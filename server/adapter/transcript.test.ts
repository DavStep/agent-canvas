import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { findTranscript, readTail } from './transcript.ts';
import { attentionOf } from '../../shared/attention.ts';

const PROJECTS = path.resolve(import.meta.dirname, '../../fixtures/projects');
const sid = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`;
const fixture = (folder: string, n: number) => path.join(PROJECTS, folder, `${sid(n)}.jsonl`);

const tempDirs: string[] = [];

/** A fresh temp folder, removed after the test whether it passes or fails. */
async function tempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

async function tempFile(lines: unknown[]): Promise<string> {
  const dir = await tempDir('ac-tail-');
  const file = path.join(dir, 't.jsonl');
  await fs.writeFile(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  return file;
}

describe('findTranscript', () => {
  it('finds <projectsDir>/*/<sessionId>.jsonl', async () => {
    expect(await findTranscript(PROJECTS, sid(1))).toBe(fixture('-work-alpha', 1));
    expect(await findTranscript(PROJECTS, sid(3))).toBe(fixture('-work-beta', 3));
  });

  it('returns null when no folder holds it', async () => {
    expect(await findTranscript(PROJECTS, sid(99))).toBeNull();
  });

  it('caches the match per sessionId', async () => {
    const dir = await tempDir('ac-projects-');
    await fs.mkdir(path.join(dir, 'b'));
    await fs.writeFile(path.join(dir, 'b', 'cached.jsonl'), '');
    const first = await findTranscript(dir, 'cached');
    expect(first).toBe(path.join(dir, 'b', 'cached.jsonl'));
    await fs.mkdir(path.join(dir, 'a'));
    await fs.writeFile(path.join(dir, 'a', 'cached.jsonl'), '');
    expect(await findTranscript(dir, 'cached')).toBe(first);
  });

  it('finds a transcript that appears after a miss', async () => {
    const dir = await tempDir('ac-projects-');
    expect(await findTranscript(dir, 'later')).toBeNull();
    await fs.mkdir(path.join(dir, 'x'));
    await fs.writeFile(path.join(dir, 'x', 'later.jsonl'), '');
    expect(await findTranscript(dir, 'later')).toBe(path.join(dir, 'x', 'later.jsonl'));
  });

  it('looks again when the cached file no longer exists', async () => {
    const dir = await tempDir('ac-projects-');
    await fs.mkdir(path.join(dir, 'a'));
    await fs.mkdir(path.join(dir, 'b'));
    await fs.writeFile(path.join(dir, 'a', 'moved.jsonl'), '');
    expect(await findTranscript(dir, 'moved')).toBe(path.join(dir, 'a', 'moved.jsonl'));
    await fs.rename(path.join(dir, 'a', 'moved.jsonl'), path.join(dir, 'b', 'moved.jsonl'));
    expect(await findTranscript(dir, 'moved')).toBe(path.join(dir, 'b', 'moved.jsonl'));
    await fs.rm(path.join(dir, 'b', 'moved.jsonl'));
    expect(await findTranscript(dir, 'moved')).toBeNull();
  });
});

describe('readTail', () => {
  it("reads the title: the owner's over the app's, and keeps it once the records scroll out of the window", async () => {
    const file = await tempFile([{ type: 'ai-title', aiTitle: 'First' }, { type: 'ai-title', aiTitle: 'Chat titles' }]);
    expect((await readTail(file)).title).toBe('Chat titles');
    await fs.appendFile(file, JSON.stringify({ type: 'custom-title', customTitle: 'Mine' }) + '\n' + JSON.stringify({ type: 'ai-title', aiTitle: 'Later' }) + '\n');
    expect((await readTail(file)).title).toBe('Mine');
    await fs.appendFile(file, JSON.stringify({ type: 'last-prompt', lastPrompt: 'x'.repeat(300) }) + '\n');
    expect((await readTail(file, 200)).title).toBe('Mine');
  });

  it('reads every field from a full tail, skipping a line that fails to parse', async () => {
    expect(await readTail(fixture('-work-alpha', 1))).toEqual({
      title: 'Invented title',
      lastPrompt: 'Please tidy the invented parser module.',
      lastAnswer: 'First invented paragraph.\n\nSecond invented paragraph.',
      recentSteps: [{ kind: 'read', label: 'Read parser.ts', status: 'done' }],
      branch: 'feature/tidy',
      model: 'claude-invented-2',
      outcome: { kind: 'answer', declared: false },
      pendingTool: null,
      lastBlock: 'thinking',
    });
  });

  it('pairs results by call id and keeps only completed steps from this turn', async () => {
    const call = (id: string) => ({ type: 'assistant', timestamp: '2026-01-01T00:00:00Z',
      message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command: id } }] } });
    const result = (id: string, failed = false) => ({ type: 'user', timestamp: '2026-01-01T00:00:02Z',
      message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: failed }] } });
    const file = await tempFile([call('old'), result('old'), { type: 'user', message: { content: 'next' } },
      call('pending'), call('test'), result('test', true)]);
    expect((await readTail(file)).recentSteps).toEqual([{ kind: 'command', label: 'Bash test', status: 'failed', durationMs: 2000 }]);
  });

  it('reports a pending Bash call with its command', async () => {
    const tail = await readTail(fixture('-work-alpha', 2));
    expect(tail.pendingTool?.name).toBe('Bash');
    expect(tail.pendingTool?.input.command).toBe('npm test');
    expect(tail.lastBlock).toBe('tool_use');
    expect(tail.lastAnswer).toBe('Running the tests now.');
  });

  it('reports no pending tool once a later user record carries its tool_result', async () => {
    const tail = await readTail(fixture('-work-beta', 3));
    expect(tail.pendingTool).toBeNull();
    expect(tail.lastAnswer).toBeNull();
  });

  it('reports the earlier parallel call when only the later one has a result', async () => {
    const tail = await readTail(fixture('-work-beta', 6));
    expect(tail.pendingTool).toEqual({ name: 'Bash', input: { command: 'sleep 60' } });
    expect(tail.lastBlock).toBe('tool_use');
  });

  it('reports no pending tool when every parallel call has a result', async () => {
    expect((await readTail(fixture('-work-beta', 7))).pendingTool).toBeNull();
  });

  it('joins an answer split over records that share one message.id, in order', async () => {
    const tail = await readTail(fixture('-work-beta', 8));
    expect(tail.lastAnswer).toBe('Invented part one.\n\nInvented part two.');
  });

  it('uses only the last text record when it has no message.id', async () => {
    const file = await tempFile([
      { type: 'assistant', message: { content: [{ type: 'text', text: 'one' }] } },
      { type: 'assistant', message: { content: [{ type: 'text', text: 'two' }] } },
    ]);
    expect((await readTail(file)).lastAnswer).toBe('two');
  });

  it('does not count a tool_result that comes before its tool_use', async () => {
    const file = await tempFile([
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'same' }] } },
      { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'same', name: 'Bash', input: {} }] } },
    ]);
    expect((await readTail(file)).pendingTool?.name).toBe('Bash');
  });

  it('never reports an unanswered call from before the last real prompt as pending', async () => {
    const file = await tempFile([
      { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'old', name: 'Bash', input: { command: 'sleep 9' } }] } },
      { type: 'user', message: { content: 'A new prompt, typed as a string.' } },
      { type: 'assistant', message: { content: [{ type: 'text', text: 'On it.' }] } },
    ]);
    expect((await readTail(file)).pendingTool).toBeNull();
    const blocks = await tempFile([
      { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'old', name: 'Bash', input: {} }] } },
      { type: 'user', message: { content: [{ type: 'text', text: 'A new prompt, as blocks.' }] } },
    ]);
    expect((await readTail(blocks)).pendingTool).toBeNull();
  });

  it('still reports a call made after the last prompt, and does not count tool results or sidechain prompts as prompts', async () => {
    const file = await tempFile([
      { type: 'user', message: { content: 'Run the tests.' } },
      { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'a', name: 'Read', input: {} }] } },
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'a' }] } },
      { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'b', name: 'Bash', input: { command: 'npm test' } }] } },
      { type: 'user', isSidechain: true, message: { content: 'A subagent prompt.' } },
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'unrelated' }] } },
    ]);
    expect((await readTail(file)).pendingTool).toEqual({ name: 'Bash', input: { command: 'npm test' } });
  });

  it('ignores sidechain records', async () => {
    expect(await readTail(fixture('-work-beta', 4))).toEqual({
      lastPrompt: null,
      lastAnswer: 'Main invented answer.',
      branch: 'main',
      model: 'claude-invented-main',
      outcome: { kind: 'answer', declared: false },
      pendingTool: null,
      lastBlock: 'text',
    });
  });

  it('returns all null when a single 500,000-byte line exceeds the window', async () => {
    const file = fixture('-work-beta', 5);
    expect((await fs.stat(file)).size).toBe(500_000);
    expect(await readTail(file)).toEqual({
      lastPrompt: null, lastAnswer: null, branch: null, model: null, pendingTool: null, lastBlock: null,
    });
  });

  it('reads the same line whole when the window covers byte 0', async () => {
    const tail = await readTail(fixture('-work-beta', 5), 600_000);
    expect(tail.model).toBe('claude-invented-huge');
  });

  it('drops the first partial line when the read starts past byte 0', async () => {
    // Leading spaces make the cut-off remainder of the first line still valid JSON,
    // so only the drop rule keeps it out.
    const first = '   ' + JSON.stringify({ type: 'last-prompt', lastPrompt: 'first' });
    const second = JSON.stringify({ type: 'assistant', message: { model: 'm', content: [] } });
    const dir = await tempDir('ac-tail-');
    const file = path.join(dir, 't.jsonl');
    await fs.writeFile(file, `${first}\n${second}\n`);
    const tail = await readTail(file, first.length - 1 + 1 + second.length + 1);
    expect(tail.lastPrompt).toBeNull();
    expect(tail.model).toBe('m');
  });

  it('shows a prompt without its attached files block', async () => {
    const file = await tempFile([{ type: 'last-prompt', lastPrompt: '@"/Users/me/report.pdf"\n\nSummarise it' }]);
    expect((await readTail(file)).lastPrompt).toBe('Summarise it');
    const only = await tempFile([{ type: 'last-prompt', lastPrompt: '@"/Users/me/report.pdf"' }]);
    expect((await readTail(only)).lastPrompt).toBe('report.pdf');
  });

  it('cuts strings to 2000 chars', async () => {
    const long = 'y'.repeat(5000);
    const file = await tempFile([
      { type: 'last-prompt', lastPrompt: long },
      { type: 'assistant', gitBranch: long, message: { model: long, content: [
        { type: 'text', text: long },
        { type: 'tool_use', id: 't', name: 'Bash', input: { command: long } },
      ] } },
    ]);
    const tail = await readTail(file);
    expect(tail.lastPrompt).toHaveLength(2000);
    expect(tail.lastAnswer).toHaveLength(2000);
    expect(tail.branch).toHaveLength(2000);
    expect(tail.model).toHaveLength(2000);
    expect(tail.pendingTool?.input.command).toHaveLength(2000);
  });

  it('returns all null for a missing file', async () => {
    const tail = await readTail(path.join(PROJECTS, 'missing.jsonl'));
    expect(tail.lastPrompt).toBeNull();
    expect(tail.lastBlock).toBeNull();
  });
});

describe('readTail: what a finished turn leaves for the owner (shared/attention.ts)', () => {
  const prompt = { type: 'user', message: { role: 'user', content: 'Check the dashboard layout' } };
  const answer = (id: string, text: string) => ({ type: 'assistant', message: { id, role: 'assistant', model: 'claude', content: [{ type: 'text', text }] } });

  it('keeps the end of an answer longer than lastAnswer holds, so a closing question still shows', async () => {
    const long = `${'Context. '.repeat(400)}\n\nShould I ship it?`;
    const tail = await readTail(await tempFile([prompt, answer('m1', long)]));
    expect(tail.lastAnswer).toHaveLength(2000);
    expect(tail.answerEnd?.endsWith('Should I ship it?')).toBe(true);
    const short = await readTail(await tempFile([prompt, answer('m2', 'Done.')]));
    expect(short.answerEnd).toBeUndefined();
  });

  const at = (ms: number) => new Date(ms).toISOString();

  it('a screenshot a tool returned inline is something to look at, in its own turn only', async () => {
    const shot = { type: 'assistant', message: { id: 'm3', role: 'assistant', content: [{ type: 'tool_use', id: 'tu1', name: 'mcp__browser__screenshot', input: {} }] } };
    const result = { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AA==' } }] }] } };
    const withShot = await readTail(await tempFile([prompt, shot, result, answer('m4', 'The layout holds at both widths.')]));
    expect(withShot.look).toEqual([{ kind: 'image' }]);
    // A new prompt after it starts a turn with nothing to show yet.
    const later = await readTail(await tempFile([prompt, shot, result, answer('m4', 'Holds.'), { type: 'user', message: { role: 'user', content: 'Now fix the footer' } }, answer('m5', 'Fixed.')]));
    expect(later.look).toBeUndefined();
  });

  it('a screenshot file written and read during the turn is listed; an older file it read is not', async () => {
    const dir = await tempDir('ac-look-');
    const fresh = path.join(dir, 'after-dark.png');
    const old = path.join(dir, 'before.png');
    await fs.writeFile(fresh, 'png');
    await fs.writeFile(old, 'png');
    const now = Date.now();
    await fs.utimes(old, new Date(now - 3_600_000), new Date(now - 3_600_000));
    const read = (id: string, file: string) => ({ type: 'assistant', timestamp: at(now), message: { id: `r${id}`, role: 'assistant', content: [{ type: 'tool_use', id, name: 'Read', input: { file_path: file } }] } });
    const image = (id: string) => ({ type: 'user', timestamp: at(now), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AA==' } }] }] } });
    // The app's note after a Read ("[Image: …]") is in the owner's voice but is no prompt.
    const note = { type: 'user', isMeta: true, timestamp: at(now), message: { role: 'user', content: '[Image: original 2880x1800, displayed at 2000x1250.]' } };
    const tail = await readTail(await tempFile([
      { ...prompt, timestamp: at(now - 60_000) },
      read('a', fresh), image('a'), note, read('b', old), image('b'), note,
      { ...answer('m6', 'Checked the dark theme; the header holds.'), timestamp: at(now + 1000) },
    ]));
    expect(tail.look).toEqual([{ kind: 'image', path: fresh }]);
  });

  it('reads where a turn handed its work: calls to other sessions that went through', async () => {
    const use = (id: string, name: string, input: object) => ({ type: 'assistant', message: { id: `m${id}`, role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
    const result = (id: string, text: string, isError = false) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: isError, content: [{ type: 'text', text }] }] } });
    const tail = await readTail(await tempFile([
      { type: 'user', message: { role: 'user', content: 'Why is the globe so high? Tell the top bar session.' } },
      use('a', 'mcp__canvas__send_to_session', { prompt: 'Lower the globe', id: '2881ca08' }), result('a', 'Sent to One-row top bar and planet chat morph (2881ca08).'),
      use('b', 'mcp__canvas__send_to_session', { id: 'gone', prompt: 'x' }), result('b', 'No session gone on the canvas.', true),
      use('c', 'mcp__canvas__stop_session', { id: 'other' }), result('c', 'Stopped Other.'),
      answer('m9', 'I sent your note to the top bar session.'),
    ]));
    expect(tail.handoffs).toEqual([{ id: '2881ca08', name: 'One-row top bar and planet chat morph' }]);
    const plain = await readTail(await tempFile([prompt, answer('m10', 'It sits bottom-left.')]));
    expect(plain.handoffs).toBeUndefined();
  });

  it('reads what the last turn amounts to: its Outcome line held to its tools, else what they did', async () => {
    const use = (id: string, name: string, input: object) => ({ type: 'assistant', message: { id: `m${id}`, role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
    const result = (id: string, isError = false) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: isError, content: [{ type: 'text', text: 'ok' }] }] } });
    const ask = { type: 'user', message: { role: 'user', content: 'Fix the zones' } };
    // Says verified, but the tests ran before its last edit.
    const claimed = await readTail(await tempFile([ask,
      use('a', 'Bash', { command: 'npm test' }), result('a'), use('b', 'Edit', { file_path: '/x/zones.ts' }), result('b'),
      use('c', 'Bash', { command: 'git push origin main' }), result('c'),
      answer('o1', 'Outcome: Changed · verified\n\nFixed the zones.')]));
    expect(claimed.outcome).toMatchObject({ kind: 'unverified', where: { at: 'main' }, declared: true });
    // No line: an edit and a passing check after it.
    const checked = await readTail(await tempFile([ask, use('a', 'Edit', { file_path: '/x/zones.ts' }), result('a'),
      use('b', 'Bash', { command: 'npx vitest run' }), result('b'), answer('o2', 'Fixed.')]));
    expect(checked.outcome).toEqual({ kind: 'verified', declared: false });
    // A failed check is no evidence.
    const failed = await readTail(await tempFile([ask, use('a', 'Edit', { file_path: '/x/zones.ts' }), result('a'),
      use('b', 'Bash', { command: 'npm test' }), result('b', true), answer('o3', 'Fixed.')]));
    expect(failed.outcome?.kind).toBe('unverified');
    // Read only, and a plan for the owner to approve.
    const planned = await readTail(await tempFile([ask, use('a', 'Read', { file_path: '/x/zones.ts' }), result('a'),
      answer('o4', 'Plan: key zones by git root. Shall I build it?')]));
    expect(planned.outcome).toEqual({ kind: 'planned', declared: false });
    // An earlier turn's answer says nothing about a turn still going.
    const open = await readTail(await tempFile([answer('o5', 'Fixed.'), ask, use('a', 'Edit', { file_path: '/x/zones.ts' })]));
    expect(open.outcome).toBeUndefined();
  });

  it('keeps the open Question block of the last answer, and none once the owner has written again', async () => {
    const ask = { type: 'user', message: { role: 'user', content: 'Update the docs' } };
    const asks = await readTail(await tempFile([ask, answer('q1', 'Outcome: Changed · unverified\n\nDone.\n\nQuestion: Merge `base-army` into main?\n\nSuggestion: try venue 7.')]));
    expect(asks.openQuestion).toBe('Merge `base-army` into main?');
    const replied = await readTail(await tempFile([ask, answer('q2', 'Question: Merge it?'), { type: 'user', message: { role: 'user', content: 'yes' } }]));
    expect(replied.openQuestion).toBeUndefined();
    const suggests = await readTail(await tempFile([ask, answer('q3', 'Done.\n\nSuggestion: try venue 7.')]));
    expect(suggests.openQuestion).toBeUndefined();
  });

  it('regression: a status-only turn ending to let the app restart has nothing to look at', async () => {
    // Session 5fde44bb's last turn (trimmed): it ran the update and said what it would do after the
    // relaunch ("I'll … save the … screenshots … to /tmp/verify-ring2/after"). Shown as "To look
    // at" by 0.2.10's word match; it is Done.
    const tail = await readTail(path.resolve(import.meta.dirname, '../../fixtures/look/status-only-turn.jsonl'));
    expect(tail.lastAnswer).toMatch(/^I've started installing 0\.2\.13/);
    expect(tail.look).toBeUndefined();
    const view = { state: 'needs_you' as const, need: 'reply' as const, lastPrompt: tail.lastPrompt, lastAnswer: tail.lastAnswer, recentSteps: tail.recentSteps ?? [] };
    expect(attentionOf(view)).toBe('done');
  });
});
