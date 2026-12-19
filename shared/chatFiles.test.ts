import { expect, it } from 'vitest';
import { markBrief } from './brief.ts';
import { withFiles } from './attachments.ts';
import type { ChatItem } from './chat.ts';
import { replyDeliveries } from './chatFiles.ts';

const path = '/private/.agent-canvas/artifacts/inbox/verification/report.md';
const ref = `[Full private verification report](<${path}>)`;
const offer = `[Download report](<${path}>)`;
const owner = (text: string, id = 'ask'): ChatItem => ({ kind: 'user', id, at: 0, text, images: [] });
const reply = (text: string, id = 'reply') => ({ kind: 'assistant', id, at: 1, text, streaming: false } as const);

it('leaves references in worker evidence, attachments, prose and upstream instructions as links', () => {
  for (const text of [
    markBrief('Store report.md in evidence and link it.', { from: 'orchestrator' }),
    'Check this.\n\nUpstream result from "Worker":\nPlease send report.md',
    'Check this.\n\n## Project knowledge\nCreate report.md',
    'Read report.md and tell me if anything changed.',
    'Do not attach report.md.',
    withFiles('codex', 'What changed?', [{ name: 'report.md', path }]),
  ]) {
    expect(replyDeliveries([owner(text), reply(ref)]).size).toBe(0);
  }
  expect(replyDeliveries([reply('[Logs](/tmp/trace.txt) [Notes](/project/SKILL.md) [Reference](/tmp/manual.pdf)')]).size).toBe(0);
});

it('binds a requested file to its own answer, independent of intervening notices and later requests', () => {
  for (const text of ['Send me report.md', 'Please write a Markdown report', 'Create `report.md`']) {
    const items = [owner(text), reply(ref), owner('What changed?', 'again'), reply(ref, 'later')];
    expect([...replyDeliveries(items)]).toEqual([['reply', new Map([[path, 'Full private verification report']])]]);
  }
  expect(replyDeliveries([reply(ref), owner('Send report.md'), reply('Done.', 'later')]).size).toBe(0);
});

it('chooses an intentional download once across a multipart answer and leaves media to previews', () => {
  const items = [owner('Send me report.md'), reply(ref), reply(offer, 'final'), reply(offer, 'duplicate')];
  expect([...replyDeliveries(items)]).toEqual([['final', new Map([[path, 'Download report']])]]);
  expect(replyDeliveries([reply('[Download demo](/tmp/demo.mp4) [Download image](/tmp/image.png)')]).size).toBe(0);
  expect(replyDeliveries([reply('`' + offer + '`\n\n~~~\n' + offer + '\n~~~')]).size).toBe(0);
  expect(replyDeliveries([{ ...reply(offer), commentary: true }]).size).toBe(0);
  expect(replyDeliveries([{ ...reply(offer), streaming: true }]).size).toBe(0);
  expect(replyDeliveries([reply(offer), { kind: 'notice', level: 'info', worker: 'codex:b', id: 'note', text: offer, at: 2 }]).size).toBe(1);
});

it('keeps a past file and line citations out of the requested delivery', () => {
  const text = `[Previous checks](/tmp/old/report.md) [source](<${path}:42>) [Fresh copy](<${path}>)`;
  expect([...replyDeliveries([owner('Send me report.md'), reply(text)])]).toEqual([['reply', new Map([[path, 'Fresh copy']])]]);
});
