// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { session } from '../testSession.ts';
import type { Snapshot } from '../../../shared/types.ts';

it('retains pins and reminders after reload and rejects expired, replaced and ineligible requests atomically', async () => {
  const chat = session({ id: 'a', state: 'needs_you', need: 'permission' });
  const snap: Snapshot = { sessions: [chat], generatedAt: 1, demo: true, banners: { claude: null, codex: null },
    layout: { version: 1, zones: [], assignments: {} } };
  const args = { id: 'a', cwd: chat.cwd, startedAt: chat.startedAt, expires: Date.now() + 5000 };
  const key = 'agent-canvas.conversation-order';
  localStorage.setItem(key, JSON.stringify({ messages: { a: 10 }, opened: { a: 20 }, manualZones: ['folder:a'] }));
  const first = await import('./conversations.ts');
  const change = { ...args, pinned: true, attention: true };
  expect(first.chatFlags(snap, change).isError).toBe(false);
  const saved = localStorage.getItem(key)!;
  expect(JSON.parse(saved)).toMatchObject({ messages: { a: 10 }, opened: { a: 20 }, manualZones: ['folder:a'], pins: ['a'], attentionMarks: ['a'] });
  vi.resetModules();
  const { chatFlags } = await import('./conversations.ts');
  expect(JSON.parse(chatFlags(snap, args).text)).toMatchObject({ pinned: true, attention: true, changed: false });
  for (const stale of [{ expires: 1 }, { cwd: '/work/other' }, { id: 'none' }, { startedAt: 22 }]) {
    expect(chatFlags(snap, { ...args, ...stale, attention: false }).isError).toBe(true);
  }
  chat.chatKind = 'infra';
  expect(chatFlags(snap, { ...args, pinned: true, attention: false }).isError).toBe(true);
  expect(localStorage.getItem(key)).toEqual(saved);
  expect(chatFlags(snap, { ...args, attention: false }).isError).toBe(false);
  expect(chat.need).toBe('permission');
});
