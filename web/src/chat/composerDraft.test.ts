import { expect, it } from 'vitest';
import { composerDraft } from './composerDraft.ts';
import { composerSuggestion } from './composerSuggestion.ts';
import type { ChatItem } from '../../../shared/chat.ts';

const original = { text: 'Check these', files: [{ name: 'log.txt', path: '/test/log.txt' }], images: [{ mime: 'image/png', dataUrl: 'data:image/png;base64,AA==' }] };
const empty = { text: '', files: [], images: [] };

it('clears at submission, gates duplicate gestures and restores every attachment after reopening', () => {
  const store = composerDraft('restore');
  const close = store.subscribe(() => {});
  store.edit(original);
  const sent = store.begin()!;
  expect(store.read().draft).toEqual(empty);
  expect(store.begin()).toBeNull();
  close();
  expect(composerDraft('restore')).toBe(store);
  store.reject(sent, 'Offline');
  expect(store.read().draft).toEqual(original);
  const [failure] = store.read().failed;
  expect(store.begin(failure)).toBe(sent);
  expect(store.begin(failure)).toBeNull();
  store.confirm();
  expect(composerDraft('restore')).not.toBe(store);
  expect(store.read()).toEqual({ draft: empty, failed: [], pending: false });
});

it('keeps later typing and files separate, even when the new text matches the old', () => {
  const store = composerDraft('newer');
  store.edit(original);
  const sent = store.begin()!;
  store.edit({ text: original.text, files: [{ name: 'next', path: '/test/next' }] });
  const next = store.read().draft;
  store.reject(sent, 'Offline');
  expect(store.read().draft).toBe(next);
  expect(store.begin(store.read().failed[0])).toBe(sent);
  store.confirm();
  expect(store.read().draft).toBe(next);
  expect(store.begin()).toBe(next);
  store.confirm();
});

it('moves the next draft from a first-message panel to its assigned session', () => {
  const store = composerDraft('agent-start:test');
  store.edit(original);
  store.begin();
  store.edit({ text: 'While you work' });
  store.confirm('live-chat');
  expect(store.read().draft).toEqual(empty);
  expect(composerDraft('live-chat').read().draft.text).toBe('While you work');
});

it('uses only the latest finished answer and ignores fenced examples', () => {
  const answer = (text: string): ChatItem => ({ kind: 'assistant', id: 'a', at: 1, streaming: false, text });
  const items = [answer('Suggestion: Outdated'), { kind: 'user', at: 2, id: 'u', text: 'Next', images: [] } as ChatItem,
    answer('~~~\nSuggestion: Example\n~~~\n\nSuggestion: Check the preview')];
  expect(composerSuggestion(items, false, false)).toBe('Check the preview');
  expect(composerSuggestion(items, true, false)).toBe('Give me a progress update');
  expect(composerSuggestion(items, false, true)).toBe('Continue');
  expect(composerSuggestion([answer('Question: Where?\n\n- Chat\n- Canvas')], false, false)).toBe('Chat');
});
