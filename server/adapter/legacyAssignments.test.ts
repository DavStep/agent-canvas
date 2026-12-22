import { expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { legacyAssignmentDetails } from './codex.ts';
import { markSubmission } from '../../shared/operations.ts';
import { markBrief } from '../../shared/brief.ts';

it('recovers each exact marked brief and refuses a later user message’s blocked answer in the same turn', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'old-assignment-'));
  try {
    const db = new DatabaseSync(path.join(dir, 'thread_history_1.sqlite'));
    db.exec('CREATE TABLE thread_items(thread_id, turn_id, rollout_ordinal INTEGER, item_type, item_json)');
    const put = db.prepare('INSERT INTO thread_items VALUES (?, ?, ?, ?, ?)');
    const prompt = (key: string, title: string) => JSON.stringify({content:[{type:'text', text:markSubmission(markBrief(title, {from:'orchestrator'}), key)}]});
    put.run('worker','a',1,'userMessage',prompt('first','Gather evidence'));
    put.run('worker','a',2,'userMessage',prompt('second','Release candidate'));
    put.run('worker','a',3,'agentMessage',JSON.stringify({phase:'final_answer',text:'Outcome: Blocked\n\nSigning key unavailable.'}));
    db.close();
    const records = ['first','second'].map(id => ({ id, origin:'owner', worker:'codex:worker', at:1, outcome:'blocked' as const }));
    expect([...(await legacyAssignmentDetails(dir, records))].sort()).toEqual([
      ['first',{title:'Gather evidence'}], ['second',{title:'Release candidate',reason:'Signing key unavailable.'}],
    ]);
  } finally { await rm(dir, { recursive:true, force:true }); }
});

it('recovers only the marked completed submission and its own walkthrough across later stops and steers', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'assignment-evidence-'));
  try {
    const db = new DatabaseSync(path.join(dir, 'thread_history_1.sqlite'));
    db.exec('CREATE TABLE thread_items(thread_id, turn_id, rollout_ordinal INTEGER, item_type, item_json, item_id); CREATE TABLE thread_turns(thread_id,turn_id,started_at,completed_at,status,final_agent_item_id)');
    const put = db.prepare('INSERT INTO thread_items VALUES (?, ?, ?, ?, ?, ?)');
    const finish = db.prepare('INSERT INTO thread_turns VALUES (?, ?, ?, ?, ?, ?)');
    const msg = (turn: string, n: number, text: string) => put.run('w', turn, n, 'userMessage', JSON.stringify({content:[{text}]}), String(n));
    const keys = ['install', 'restore', 'steered', 'cancel'];
    for (const [index, key] of keys.entries()) {
      const at = 10 * index;
      msg(key, at, markSubmission('Carry out this assignment', key));
      // The envelope can exceed the history reader's short prompt projection.
      if (key === 'install') msg(key, at + 1, '<send_user_message_question_reply>' +
        JSON.stringify([{ questionItemId: 'q', answer: 'x'.repeat(5000) }]) + '</send_user_message_question_reply>');
      if (key === 'steered') msg(key, at + 1, 'Do a different job');
      put.run('w', key, at + 2, 'agentMessage', JSON.stringify({phase:'final_answer',text:'Outcome: Changed · verified · installed v1.2.3'}), String(at + 2));
      finish.run('w', key, at, at + 2, key === 'cancel' ? 'interrupted' : 'completed', String(at + 2));
    }
    db.close();
    const file = path.join(dir, 'walkthrough.json');
    const records = keys.map(id => ({ id, origin: 'o', worker: 'codex:w', at: 1, outcome: 'unknown' as const }));
    const read = () => legacyAssignmentDetails(dir, records, new Set(keys), () => dir);
    await writeFile(file, JSON.stringify({ title: 'Recovery', itemId: '12', checks: [{ label: 'File hashes', status: 'pass' }] }));
    const result = await read();
    expect(result.get('install')?.evidence?.outcome.where?.at).toBe('installed');
    expect(result.get('install')?.evidence?.walkthroughPassed).toBeUndefined();
    expect(result.get('restore')?.evidence?.walkthroughPassed).toBe(true);
    for (const key of ['steered', 'cancel']) expect(result.get(key)?.evidence).toBeUndefined();
    await writeFile(file, JSON.stringify({ title: 'Recovery', itemId: '12', checks: [{ label: 'File hashes', status: 'fail' }] }));
    expect((await read()).get('restore')?.evidence?.walkthroughPassed).toBeUndefined();
  } finally { await rm(dir, { recursive: true, force: true }); }
});
