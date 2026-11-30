import { describe, expect, it } from 'vitest';
import { AgentRequests } from './agentRequests.ts';
import type { ChatUpdate } from '../shared/chat.ts';
import { requestMessage, type AgentRequest } from '../shared/agentRequests.ts';
import type { QueuedRun } from '../shared/runs.ts';

function handoff(name: string, target: string, output: string, status: 'running' | 'done' = 'done'): ChatUpdate {
  return { op: 'upsert', item: { kind: 'tool', id: name, at: 1, tool: 'mcp', name, target, output, status, exitCode: null, diffs: [] } };
}

describe('canvas agent requests', () => {
  it('keeps identical sends distinct and follows a delegated worker after the originating chat closes', () => {
    const book = new AgentRequests();
    const states = new Map<string, AgentRequest['status']>([['a', 'working'], ['worker', 'waiting']]);
    const read = () => book.views(id => states.get(id) ?? 'done', () => undefined);
    book.add('a', 'Fix checkout', 1);
    book.update('a', handoff('start_task', '/project', 'Its chat id is worker.'));
    book.add('a', 'Fix checkout', 2);
    const [first, second] = read();
    expect(first!.id).not.toBe(second!.id);
    states.delete('a');
    expect(read().find(r => r.id === first!.id)?.status).toBe('waiting');
    expect(read().find(r => r.id === second!.id)?.status).toBe('done');
    states.clear();
    expect(read().every(r => r.status === 'done')).toBe(true);
  });

  it('keeps an in-flight handoff attached to the request that started it when another message arrives', () => {
    const book = new AgentRequests();
    book.add('thread', 'Start a worker', 1);
    book.update('thread', handoff('start_task', '/project', '', 'running'));
    book.add('thread', 'Check something else', 2);
    book.update('thread', handoff('start_task', '/project', 'Its chat id is child.'));
    book.update('thread', { op: 'queuedTurns', remaining: 1, failed: false });
    const rows = book.views(id => id === 'child' ? 'waiting' : 'working', () => undefined);
    expect(rows.map(r => [r.label, r.status])).toEqual([['Start a worker', 'waiting'], ['Check something else', 'working']]);
    expect(book.views(id => id === 'child' ? 'done' : 'working', () => undefined)[0]!.status).toBe('done');
  });

  it('follows queued handoffs into their actual worker and keeps a stopped turn distinct from completion', () => {
    const book = new AgentRequests();
    const run: QueuedRun = { id: 'run-abc', target: { kind: 'session', id: 'worker' }, prompt: 'Fix', after: [], mode: 'all',
      handOff: false, by: 'agent', state: 'waiting', createdAt: 3 };
    book.add('a', 'Ask a worker', 4);
    book.update('a', handoff('send_to_session', 'worker', 'Queued for Worker (position 1, run run-abc): it goes next.'));
    const read = (status: AgentRequest['status']) => book.views(id => id === 'worker' ? status : 'done', () => run)[0]!.status;
    expect(read('working')).toBe('queued');
    run.state = 'started';
    run.startedId = 'worker';
    expect(read('working')).toBe('working');
    book.update('worker', { op: 'upsert', item: { kind: 'notice', id: 's', at: 5, level: 'info', text: 'Stopped' } });
    expect(read('done')).toBe('stopped');
  });

  it('does not play a successful merge for a failed Claude result', () => {
    const book = new AgentRequests();
    book.add('thread', 'Fix checkout', 1);
    book.update('thread', { op: 'queuedTurns', remaining: 0, failed: true });
    expect(book.views(() => 'done', () => undefined)[0]!.status).toBe('stopped');
  });

  it('keeps active requests when trimming history and finds a repeated prompt in reopened history', () => {
    const book = new AgentRequests();
    book.add('a', 'Run it', 1, 'a1');
    for (let i = 2; i <= 51; i++) book.add('b', 'Run it', i);
    const rows = book.views(id => id === 'a' ? 'working' : 'done', () => undefined);
    expect(rows).toHaveLength(41);
    const msg = (id: string, at: number) => ({ kind: 'user' as const, id, at, text: 'Run it', images: [] });
    expect(requestMessage(rows.at(-1)!, [msg('a1', 0), msg('other', 1)])).toBe('a1');
    expect(requestMessage(rows.find(r => r.at === 51)!, [msg('old', 44), msg('right', 51)])).toBe('right');
  });
});
