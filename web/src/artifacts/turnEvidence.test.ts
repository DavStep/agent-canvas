import { expect, test } from 'vitest';
import type { ChatItem } from '../../../shared/chat.ts';
import type { MediaArtifact, SessionArtifacts } from '../../../shared/artifacts.ts';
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
  expect(visible.groups.get('one')?.media).toEqual(['old']);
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
  expect(placed.options.get(optionKey(q.id,'density','Compact'))).toEqual([m]);
  expect(placed.groups.get(null)?.media).toEqual(['unlinked']);
  expect(turnEvidence(record, [...items,{...q,status:'answered'}], '/work').options.get(optionKey(q.id,'density','Compact'))).toEqual([m]);
});
