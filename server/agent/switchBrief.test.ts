import { expect, it } from 'vitest';
import { readBrief } from '../../shared/brief.ts';
import type { ChatItem } from '../../shared/chat.ts';
import { switchBrief } from './switchBrief.ts';

const user = (id: string, text: string): ChatItem => ({ kind: 'user', id, at: 1, text, images: [] });
const answer = (id: string, text: string): ChatItem => ({ kind: 'assistant', id, at: 1, text, streaming: false });

it('carries the exchange oldest first, the open plan, and asks only for an acknowledgement', () => {
  const text = switchBrief({ fromName: 'Codex subscription', toName: 'Claude · Work', resume: false, state: {
    hasOlder: false,
    plan: [{ step: 'Ship the fix', status: 'inProgress' }, { step: 'Done already', status: 'completed' }],
    items: [user('u1', 'Fix the login bug'), answer('a1', 'Handed it to the Login fix chat.'), user('u2', 'And add a test'),
      answer('a2', "You've hit your usage limit. Try again later.")],
  } });
  const { mark, body } = readBrief(text);
  expect(mark).toEqual({ from: 'switch', title: 'Carried over from Codex subscription' });
  expect(body).toMatch(/^Summary: The owner moved this conversation from Codex subscription to Claude · Work\./);
  expect(body.indexOf('Owner: Fix the login bug')).toBeLessThan(body.indexOf('You: Handed it to the Login fix chat.'));
  expect(body).toContain('Owner: And add a test');
  expect(body).not.toContain('usage limit. Try again');
  expect(body).toContain('- Ship the fix');
  expect(body).not.toContain('Done already');
  expect(body).toMatch(/one short line .* Do not call tools/);
});

it('keeps the newest messages within its size and says when earlier ones were left out; after a limit it goes on', () => {
  const items = Array.from({ length: 40 }, (_, i) => user(`u${i}`, `message ${i} ` + 'x'.repeat(2000)));
  const body = readBrief(switchBrief({ fromName: 'A', toName: 'B', resume: true, state: { hasOlder: true, plan: [], items } })).body;
  expect(body).toContain('message 39');
  expect(body).not.toContain('message 0 ');
  expect(body).toContain('Earlier messages were left out');
  expect(body).toContain('Continue where it left off.');
  expect(body.length).toBeLessThan(30_000);
});
