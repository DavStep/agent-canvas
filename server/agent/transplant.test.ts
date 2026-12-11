import { mkdtemp, mkdir, readFile, rm, writeFile, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { claudeSlug, copyClaudeSession, copyCodexThread, findRollout } from './transplant.ts';

let root: string;
beforeEach(async () => { root = await mkdtemp(path.join(os.tmpdir(), 'transplant-')); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

const jsonl = (rows: object[]) => rows.map(r => JSON.stringify(r)).join('\n') + '\n';
const read = async (file: string) => (await readFile(file, 'utf8')).trim().split('\n').map(l => JSON.parse(l) as Record<string, unknown>);

describe('copyClaudeSession', () => {
  const id = '11111111-2222-3333-4444-555555555555';
  const write = async (home: string, cwd: string, rows: object[]) => {
    const dir = path.join(home, 'projects', claudeSlug(cwd));
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, `${id}.jsonl`), jsonl(rows));
  };

  it('copies into the other home under the new folder and rewrites the recorded folder', async () => {
    const a = path.join(root, 'a'), b = path.join(root, 'b');
    await write(a, '/agent', [
      { type: 'summary', summary: 'x' },
      { type: 'user', uuid: 'u1', cwd: '/agent', message: { role: 'user', content: 'hi' } },
      { type: 'assistant', uuid: 'a1', cwd: '/agent', message: { role: 'assistant', content: [{ type: 'text', text: 'hello' }] } },
    ]);
    const r = await copyClaudeSession({ fromHome: a, toHome: b, id, fromCwd: '/agent', toCwd: '/agent/profiles/work' });
    expect(r).toEqual({ copied: true, file: path.join(b, 'projects', claudeSlug('/agent/profiles/work'), `${id}.jsonl`) });
    const rows = await read((r as { file: string }).file);
    expect(rows.map(x => x.cwd)).toEqual([undefined, '/agent/profiles/work', '/agent/profiles/work']);
    expect(rows[2]!.message).toEqual({ role: 'assistant', content: [{ type: 'text', text: 'hello' }] });
  });

  it('copies back over the older copy it came from, and refuses one that went on without it', async () => {
    const a = path.join(root, 'a'), b = path.join(root, 'b');
    const u1 = { type: 'user', uuid: 'u1', cwd: '/p', message: { role: 'user', content: 'one' } };
    const a1 = { type: 'assistant', uuid: 'a1', cwd: '/p', message: { role: 'assistant', content: 'ok' } };
    await write(a, '/p', [u1, a1]);
    expect((await copyClaudeSession({ fromHome: a, toHome: b, id, fromCwd: '/p', toCwd: '/p' })).copied).toBe(true);
    // B went on (and its CLI wrote bookkeeping); A's old copy is contained in it, so it is replaced.
    const u2 = { type: 'user', uuid: 'u2', cwd: '/p', message: { role: 'user', content: 'two' } };
    await write(b, '/p', [u1, a1, { type: 'last-prompt', x: 1 }, u2]);
    await write(a, '/p', [u1, a1, { type: 'file-history-snapshot' }]);
    const back = await copyClaudeSession({ fromHome: b, toHome: a, id, fromCwd: '/p', toCwd: '/p' });
    expect(back.copied).toBe(true);
    expect((await read((back as { file: string }).file)).map(x => x.uuid)).toEqual(['u1', 'a1', undefined, 'u2']);
    // A then went on by itself: B's copy has a turn A lacks, so nothing is overwritten.
    await write(b, '/p', [u1, a1, u2, { type: 'user', uuid: 'u3', cwd: '/p', message: { role: 'user', content: 'three' } }]);
    await write(a, '/p', [u1, a1, u2, { type: 'user', uuid: 'other', cwd: '/p', message: { role: 'user', content: 'elsewhere' } }]);
    expect(await copyClaudeSession({ fromHome: a, toHome: b, id, fromCwd: '/p', toCwd: '/p' })).toEqual({ copied: false, reason: 'diverged' });
    expect((await read(path.join(b, 'projects', claudeSlug('/p'), `${id}.jsonl`))).at(-1)!.uuid).toBe('u3');
  });

  it('says so when the session is not there', async () => {
    expect(await copyClaudeSession({ fromHome: path.join(root, 'none'), toHome: root, id, fromCwd: '/p', toCwd: '/p' }))
      .toEqual({ copied: false, reason: 'missing' });
  });
});

describe('copyCodexThread', () => {
  const id = '01a26505-3374-7760-a638-a97b71a97536';
  const name = `rollout-2026-12-11T16-12-49-${id}.jsonl`;
  const write = async (home: string, rows: object[]) => {
    const dir = path.join(home, 'sessions', '2026', '12', '11');
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, name), jsonl(rows));
  };

  it('copies to the same dated path, drops encrypted reasoning and rewrites the folder', async () => {
    const a = path.join(root, 'a'), b = path.join(root, 'b');
    await write(a, [
      { type: 'session_meta', payload: { id, cwd: '/agent/codex-login' } },
      { type: 'turn_context', payload: { cwd: '/agent/codex-login', model: 'm' } },
      { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hi' }] } },
      { type: 'response_item', payload: { type: 'reasoning', encrypted_content: 'gAAA' } },
      { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'yo' }] } },
    ]);
    expect(await findRollout(a, id)).toBe(path.join(a, 'sessions', '2026', '12', '11', name));
    const r = await copyCodexThread({ fromHome: a, toHome: b, id, fromCwd: '/agent/codex-login', toCwd: '/agent/profiles/el' });
    expect(r).toEqual({ copied: true, file: path.join(b, 'sessions', '2026', '12', '11', name) });
    const rows = await read((r as { file: string }).file);
    expect(rows.map(x => (x.payload as { type?: string; cwd?: string }).type ?? (x.payload as { cwd: string }).cwd))
      .toEqual(['/agent/profiles/el', '/agent/profiles/el', 'message', 'message']);
  });

  it('copies back over the copy it came from although that one still has its reasoning', async () => {
    const a = path.join(root, 'a'), b = path.join(root, 'b');
    const user = { type: 'response_item', payload: { type: 'message', role: 'user', content: 'one' } };
    const think = { type: 'response_item', payload: { type: 'reasoning', encrypted_content: 'A' } };
    const answer = { type: 'response_item', payload: { type: 'message', role: 'assistant', content: 'ok' } };
    await write(a, [{ type: 'session_meta', payload: { id, cwd: '/x' } }, user, think, answer]);
    await copyCodexThread({ fromHome: a, toHome: b, id, fromCwd: '/x', toCwd: '/y' });
    const more = { type: 'response_item', payload: { type: 'message', role: 'user', content: 'two' } };
    await write(b, [{ type: 'session_meta', payload: { id, cwd: '/y' } }, user, answer, more]);
    const back = await copyCodexThread({ fromHome: b, toHome: a, id, fromCwd: '/y', toCwd: '/x' });
    expect(back.copied).toBe(true);
    const rows = await read((back as { file: string }).file);
    expect(rows[0]).toEqual({ type: 'session_meta', payload: { id, cwd: '/x' } });
    expect(rows.at(-1)).toEqual(more);
    expect(await readdir(path.join(a, 'sessions', '2026', '12', '11'))).toEqual([name]);
  });
});
