import { expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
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
