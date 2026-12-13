import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import type { ChatItem } from '../../../shared/chat.ts';
import type { MediaArtifact, SessionArtifacts } from '../../../shared/artifacts.ts';
import { HiddenMedia, TablePreview } from '../chat/ChatMedia.tsx';
import { AssistantItem } from '../chat/items/AssistantItem.tsx';
import { ArtifactsContext, type ArtifactsApi } from './context.ts';
import { tablePreview } from './InlineEvidence.tsx';
import { turnEvidence } from './turnEvidence.ts';

const source = [
  '| Clip | Effect |',
  '|---|---|',
  '| `3-streaks` | Light runs along each shelf edge while the shelf moves |',
  '| `6-plaque` | A gold sweep crosses the plaque as it reaches the center |',
].join('\n');
const prompt: ChatItem = { kind: 'user', id: 'u', images: [], at: 0, text: 'Compare' };
const tool: ChatItem = { kind: 'tool', id: 'record', name: 'browser_record', at: 1, tool: 'mcp', target: '', output: null, status: 'done', exitCode: null, diffs: [] };
const answer = (text: string) => ({ kind: 'assistant' as const, id: 'answer', at: 2, text, streaming: false });
const clip = (id: string, name: string): MediaArtifact => ({ id, at: 1, itemId: tool.id, kind: 'video', from: 'saved', name, file: 'browser/' + name, listed: true });
const clips = [clip('six', '6-plaque.webm'), clip('three', '3-streaks.webm')];
function record(media = clips): SessionArtifacts {
  return { sessionId: 'session', dir: '/saved', files: [], comments: [], tasks: null, plan: null, rev: 1, media,
    walkthrough: { title: 'Clips', at: 2, source: 'manifest', itemId: tool.id, media: media.map(m => m.id), checks: [] } };
}
const api = { sessionId: 'session', threads: [] } as unknown as ArtifactsApi;
function render(text: string) {
  const item = answer(text);
  const layout = turnEvidence(record(), [prompt, tool, item], '/work');
  const tables = layout.tables.get(item.id)!;
  expect(layout.groups.get(prompt.id)?.media).toEqual([]);
  expect(layout.previews.size).toBe(0);
  return renderToStaticMarkup(createElement(ArtifactsContext.Provider, { value: api },
    createElement(HiddenMedia.Provider, { value: layout.inline.get(item.id) },
      createElement(TablePreview.Provider, { value: tablePreview(tables, []) }, createElement(AssistantItem, { item, asks: true })))));
}

test('a completed comparison shows one lazy poster per card in row order, independent of manifest order', () => {
  const html = render('Here are the recordings.\n\n' + source + '\n\nQuestion: Which effects?');
  expect(html).toContain('md-row-card');
  expect([...html.matchAll(/media=(\w+)&amp;size=thumb/g)].map(m => m[1])).toEqual(['three', 'six']);
  expect(html).not.toContain('<video');
  expect(html).not.toContain('size=full');
});

test('a compact grid puts each preview in its own cell, including an exact linked file', () => {
  const html = render('Effect | Clip\n---|---\nA | [Watch](/saved/browser/3-streaks.webm)\nB | 6-plaque.webm');
  expect(html).toContain('<table>');
  expect(html).not.toContain('<video');
  expect(html).toMatch(/<td>A<\/td><td>Watch.*media=three.*<td>B<\/td><td>6-plaque.webm.*media=six/);
});

test('names outside a media column, orphaned items, prior turns and ambiguous files never supply a preview', () => {
  const missing = [prompt, answer(source)];
  const otherTurn = [tool, ...missing];
  const unrelated = [prompt, tool, answer(source.replace('Clip', 'Code'))];
  const repeated = [prompt, tool, answer(source + '\n\n' + source)];
  for (const items of [missing, otherTurn, unrelated, repeated, [prompt, tool, answer('~~~\n' + source + '\n~~~')]]) {
    expect(turnEvidence(record(), items, '/work').tables.size).toBe(0);
  }
  const media = [...clips, clip('copy', '6-plaque.mp4')];
  const result = turnEvidence(record(media), [prompt, tool, answer(source)], '/work');
  expect(result.tables.get('answer')?.get(source)?.has(1)).toBe(false);
  expect(result.groups.get('u')?.media).toEqual(['six', 'copy']);
});

test('reopening an older comparison keeps the recording on its own row after later replies', () => {
  const history = [prompt, tool, answer(source), { ...prompt, id: 'later' }, { ...answer(source), id: 'new' }];
  const layout = turnEvidence(record(), history, '/work');
  expect([...layout.tables.keys()]).toEqual(['answer']);
  expect(layout.tables.get('answer')?.get(source)?.get(1)).toMatchObject([{ column: 0, media: { id: 'six' } }]);
  expect(turnEvidence(record(), history.slice(3), '/work').tables.size).toBe(0);
});

test('an explicit question association takes priority over a matching filename in a table', () => {
  const request: ChatItem = { kind: 'question', id: 'request', at: 3, status: 'pending', answers: null,
    questions: [{ id: 'pick', header: '', text: 'Which?', multiSelect: false, allowOther: false, options: [{ label: 'A', description: '' }] }] };
  const option = { requestId: 'request', questionId: 'pick', label: 'A' };
  const layout = turnEvidence(record([{ ...clips[0]!, option }]), [prompt, tool, answer(source), request], '/work');
  expect(layout.tables.size).toBe(0);
  expect(layout.previews.get(request.id)).toMatchObject([{ id: 'six', option }]);
});

test('identically named recordings in separate turns keep distinct originals', () => {
  const newer = { ...clip('new', '6-plaque.webm'), file: 'new/6-plaque.webm', itemId: 'new-tool' };
  const history = [prompt, tool, answer(source), { ...prompt, id: 'later' }, { ...tool, id: 'new-tool' }, { ...answer(source), id: 'comparison' }];
  const layout = turnEvidence(record([...clips, newer]), history, '/work');
  expect(layout.tables.get('answer')?.get(source)?.get(1)).toMatchObject([{ media: { id: 'six' } }]);
  expect(layout.tables.get('comparison')?.get(source)?.get(1)).toMatchObject([{ media: { id: 'new' } }]);
});
