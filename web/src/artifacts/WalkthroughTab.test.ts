// The Walkthrough tab's evidence as it is drawn: thumbnails only, grouped by evidence.ts.
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import type { MediaArtifact, SessionArtifacts, Walkthrough } from '../../../shared/artifacts.ts';
import { ArtifactsContext, type ArtifactsApi } from './context.ts';
import { WalkthroughTab } from './WalkthroughTab.tsx';

const api: ArtifactsApi = {
  sessionId: 's1', sessionName: 'Claude', threads: [],
  comment: async () => {}, editReviewDraft: async () => {}, sendReview: async () => {}, reply: async () => {}, resolve: async () => {}, remove: async () => {},
};
const item = (id: string, extra: Partial<MediaArtifact> = {}): MediaArtifact => ({ id, kind: 'image', name: `${id}.png`, at: 1, from: 'saved', ...extra });

function draw(media: MediaArtifact[], source: Walkthrough['source'] = 'manifest'): string {
  const walkthrough: Walkthrough = { title: 'UI pass', checks: [], media: media.map((m) => m.id), source, at: 1 };
  const artifacts: SessionArtifacts = { sessionId: 's1', dir: '/tmp/a', plan: null, tasks: null, files: [], media, walkthrough, comments: [], rev: 1 };
  return renderToString(createElement(ArtifactsContext.Provider, { value: api }, createElement(WalkthroughTab, { walkthrough, artifacts })));
}
const opened = (html: string) => [...html.matchAll(/aria-label="Open ([^"]+)"/g)].map((m) => m[1]);
/** The disclosure under the open grid: whether it is open, what it is called and how many it holds. */
function more(html: string): { open: boolean; label: string; count: string } | null {
  const m = /<details data-testid="artifact-more"( open="")?><summary>([^<]*?)(?:<!-- -->)?\s*(?:<!-- -->)?<span>(\d+)<\/span>/.exec(html);
  return m ? { open: m[1] !== undefined, label: m[2]!.trim(), count: m[3]! } : null;
}

describe('the Walkthrough tab\'s evidence', () => {
  test('a walkthrough.json that lists no media still shows thumbnails, with crops and blanks folded behind "More evidence"', () => {
    const found = [item('icon', { compact: true }), item('s1'), item('s2'), item('s3'), item('clip', { kind: 'video' }), item('s4'), item('s5'), item('s6'), item('s7'), item('blank', { compact: true })];
    const html = draw(found);
    expect(opened(html)).toEqual(['s1.png', 's2.png', 's3.png', 'clip.png']);
    expect(more(html)).toEqual({ open: false, label: 'More evidence', count: '6' });
    expect(html).not.toContain('Also found');
    // A session that wrote no walkthrough.json is drawn the same way.
    expect(opened(draw(found, 'captured'))).toEqual(['s1.png', 's2.png', 's3.png', 'clip.png']);
  });

  test('listed media show open and the rest is "Also found", collapsed when long and open when short', () => {
    const listed = [item('a', { listed: true, caption: 'After the fix' }), item('b', { listed: true })];
    const long = draw([...listed, ...Array.from({ length: 5 }, (_, i) => item(`x${i}`))]);
    expect(opened(long)).toEqual(['After the fix', 'b.png']);
    expect(more(long)).toEqual({ open: false, label: 'Also found', count: '5' });
    const short = draw([...listed, item('x0'), item('tiny', { compact: true })]);
    expect(opened(short)).toEqual(['After the fix', 'b.png', 'x0.png', 'tiny.png']);
    expect(more(short)).toEqual({ open: true, label: 'Also found', count: '2' });
  });

  test('the gallery asks only for lazy thumbnails, and no viewer or full-size file is mounted', () => {
    const html = draw([item('a', { listed: true }), item('clip', { kind: 'video', listed: true })], 'manifest');
    const sources = [...html.matchAll(/<img[^>]*>/g)].map((m) => m[0]);
    expect(sources).toHaveLength(2);
    for (const img of sources) {
      expect(img).toContain('size=thumb');
      expect(img).toContain('loading="lazy"');
    }
    expect(html).not.toContain('size=full');
    expect(html).not.toContain('<video');
    expect(html).not.toContain('<dialog');
  });
});
