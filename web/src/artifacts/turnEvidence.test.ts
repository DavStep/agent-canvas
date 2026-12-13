import { expect, test } from 'vitest';
import type { ChatItem } from '../../../shared/chat.ts';
import type { MediaArtifact, SessionArtifacts } from '../../../shared/artifacts.ts';
import { questionFlow } from '../chat/questionFlow.ts';
import { optionKey, turnEvidence } from './turnEvidence.ts';

const u = (id: string): ChatItem => ({ id, kind: 'user', at: 1, images: [], text: 'Compare' });
const a = (id: string, text: string): ChatItem => ({ id, kind: 'assistant', at: 1, streaming: false, text });
const image = (id: string): MediaArtifact => ({ id, kind: 'image', name: 'same.png', from: '/shots/' + id + '/same.png', at: 1 });
const old = image('old');
const next = { ...image('new'), itemId: 'second' };
const unknown = image('unlinked');
const data: SessionArtifacts = { sessionId: 's', dir: '/kept', files: [], media: [old, next, unknown],
  rev: 1, plan: null, tasks: null, comments: [], walkthrough: { source: 'captured', title: 's', at: 100,
    summary: 'Done', media: ['old', 'new', 'unlinked'], checks: [{ label: 'Legacy check', status: 'pass' }] } };
const items = [u('one'), a('first', '![Old](file:///shots/old/same.png)'), u('two'), a('second', 'Done')];

test('reconciles an old path and a late item ID across turns; never dates evidence by arrival or the latest answer', () => {
  const visible = turnEvidence(data, items, '/work');
  expect(visible.previews.get('first')?.map(m => m.id)).toEqual(['old']);
  expect(visible.groups.has('one')).toBe(false);
  expect(visible.inline.get('first')).toEqual(new Set(['file:///shots/old/same.png']));
  expect(visible.groups.get('two')?.media).toEqual(['new']);
  expect(visible.groups.get(null)).toMatchObject({ media: ['unlinked'], checks: [{ label: 'Legacy check' }] });
  const paged = turnEvidence(data, items.slice(2), '/work');
  expect(paged.groups.get(null)?.media).toEqual(['old', 'unlinked']);
  expect(paged.groups.get('two')?.media).toEqual(['new']);
});

test('an ambiguous historical reference keeps its original chat previews', () => {
  const both = turnEvidence(data, [...items, a('reference', '![Review](/shots/old/same.png)')], '/work');
  expect(both.groups.get(null)?.media).toContain('old');
  expect(both.inline.get('first')?.size).toBe(0);
});

test('only the addressed option receives the image and keeps it for inspection after settlement', () => {
  const q: Extract<ChatItem,{kind:'question'}> = { kind:'question', id:'request', at:1, status:'pending', answers:null,
    questions:[{id:'density', header:'', text:'Which?', multiSelect:false, allowOther:false, options:[{label:'Compact',description:''}]}] };
  const m = { ...next, option:{ requestId:q.id, questionId:'density', label:'Compact' } };
  const record = { ...data, media:[m,unknown] };
  const placed = turnEvidence(record, [...items,q], '/work');
  expect(placed.options.get(optionKey(q.id,'density','Compact'))).toMatchObject([m]);
  expect(placed.groups.get(null)?.media).toEqual(['unlinked']);
  expect(turnEvidence(record, [...items,{...q,status:'answered'}], '/work').options.get(optionKey(q.id,'density','Compact'))).toMatchObject([m]);
});

test('a prose option uses its existing draft ID, even after settlement and history paging', () => {
  const response = a('result', '![Comparison](/shots/old/same.png)\n\nSuggestion: Try A.\n\nQuestion: Which direction?\n\n- A\n- B');
  const transcript = [u('prompt'), response];
  const flow = questionFlow(transcript, true, true)!;
  const q = flow.questions[0]!;
  expect(q.itemId).toBe(response.id);
  expect(q.id).toBe('["result",2]');
  const option = { requestId: response.id, questionId: q.id, label: 'B' };
  const m = { ...next, itemId: response.id, option };
  const record = { ...data, media: [old, m] };
  const key = optionKey(response.id, q.id, 'B');
  for (const page of [transcript, [response], [...transcript, u('later')]]) {
    const layout = turnEvidence(record, page, '/work');
    expect(layout.options.get(key)).toMatchObject([{ id: 'new', caption: 'B' }]);
    expect(layout.previews.get(response.id)?.map(m => m.id)).toEqual(['old', 'new']);
    expect([...layout.groups.values()].flatMap(g => g.media)).toEqual([]);
  }
  expect(turnEvidence(record, [a('different', 'Question: Which direction?\n\n- A\n- B')], '/work').options.size).toBe(0);
});

test('same-turn links and unique labels work without a manifest, never a filename, order or another turn', () => {
  const text = '![A](/shots/old/same.png)\n\nQuestion: Which?\n\n- A\n- [B](/shots/new/same.png)';
  const response = a('second', text);
  const record = { ...data, media: [old, next, { ...unknown, itemId: 'earlier', caption: 'A' }] };
  const layout = turnEvidence(record, [a('earlier', 'Old'), u('now'), response], '/work');
  expect([...layout.options.values()].map(ms => ms.map(m => m.caption))).toEqual([['A'], ['B']]);
  expect(layout.groups.get('earlier')?.media).toEqual(['unlinked']);
  const ambiguous = turnEvidence(record, [response, a('third', 'Question: Again?\n\n- A\n- C')], '/work');
  expect([...ambiguous.options.values()].flat().map(m => m.id)).toEqual(['new']);
  expect(ambiguous.previews.get('second')?.find(m => m.id === 'old')?.option).toBeUndefined();
});

test('a tool and answer sharing a file have one visible copy, including a tool-only inline result', () => {
  const src = 'data:image/png;base64,AAAA';
  const tool: ChatItem = { kind: 'tool', id: 'tool', name: 'exec', tool: 'other', at: 1, status: 'done', output: null,
    target: '', exitCode: null, diffs: [], media: [{ kind: 'image', src: old.from }, { kind: 'image', src }] };
  const record = { ...data, media: [old, { ...next, itemId: 'tool', sourceSlot: 1, from: 'saved' }] };
  const layout = turnEvidence(record, [u('now'), tool, a('response', '![Review](/shots/old/same.png)')], '/work');
  expect(layout.inline.get('tool')).toEqual(new Set([old.from, src]));
  expect(layout.previews.get('tool')?.map(m => m.id)).toEqual(['new']);
  expect(layout.previews.get('response')?.map(m => m.id)).toEqual(['old']);
  expect(layout.groups.has('now')).toBe(false);
});
