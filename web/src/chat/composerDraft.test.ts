import { expect, it } from 'vitest';
import { composerDraft } from './composerDraft.ts';
import { composerSuggestion, predictedReply, TAKE_SUGGESTION } from './composerSuggestion.ts';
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
  // The Suggestion paragraph stays in the thread; the composer offers only the owner's go-ahead.
  expect(composerSuggestion(items, false, false)).toBe(TAKE_SUGGESTION);
  expect(composerSuggestion([answer('~~~\nSuggestion: Example\n~~~')], false, false)).toBe('Summarize the next steps');
  expect(composerSuggestion(items, true, false)).toBe('Give me a progress update');
  expect(composerSuggestion(items, false, true)).toBe('Continue');
  expect(composerSuggestion([answer('Question: Where?\n\n- Chat\n- Canvas')], false, false)).toBe('Chat');
});

it('offers the provider\'s guess at the next message, never a Suggestion the thread already shows', () => {
  const answer = (text: string): ChatItem => ({ kind: 'assistant', id: 'a', at: 1, streaming: false, text });
  const items = [answer('Done.\n\nSuggestion: Add a TL;DR line under Communication rules.')];
  expect(predictedReply(items, 'Yes, add that line for me')).toBe('Yes, add that line for me');
  expect(predictedReply(items, '  add a TL;DR line under communication rules. ')).toBeNull();
  expect(predictedReply(items, null)).toBeNull();
  expect(predictedReply(items, '   ')).toBeNull();
});

it.each([true, false])('keeps the follow-up draft with close before confirmation = %s', closeFirst => {
  const id = 'confirm-' + closeFirst;
  const editor = composerDraft(id);
  const close = editor.subscribe(() => {});
  editor.edit({ text: 'one' });
  editor.begin();
  editor.edit(original);
  if (closeFirst) close();
  editor.confirm();
  if (!closeFirst) close();
  expect(composerDraft(id).read().draft).toEqual(original);
});

it('bounds closed drafts by recency without evicting active or pending editors', () => {
  const active = composerDraft('active');
  const close = active.subscribe(() => {});
  const pending = composerDraft('pending');
  pending.edit(original);
  pending.begin();
  for (let i = 0; i < 21; i++) composerDraft('recent-' + i).edit(original);
  expect(composerDraft('recent-0').read().draft).toEqual(empty);
  expect(composerDraft('recent-1').read().draft).toEqual(original);
  expect(composerDraft('active')).toBe(active);
  expect(composerDraft('pending')).toBe(pending);
  close();
  pending.confirm();
});

it('counts the images of a failed send once and evicts old attachments under pressure', () => {
  const large = { images: [{ mime: 'image/png', dataUrl: 'A'.repeat(22 * 1024 * 1024) }] };
  const first = composerDraft('large-first');
  first.edit(large);
  first.reject(first.begin()!, 'Offline');
  expect(composerDraft('large-first')).toBe(first);
  const second = composerDraft('large-second');
  second.edit(large);
  expect(composerDraft('large-first').read().draft).toEqual(empty);
  expect(composerDraft('large-second')).toBe(second);
  second.edit(empty);
});
