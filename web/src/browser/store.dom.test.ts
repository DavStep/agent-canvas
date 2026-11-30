// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mergeViews, useBrowserFrames, useBrowserPresence, useBrowserView, type ShownFrame } from './store.ts';
import { browserFrame, browserView, installFakeBrowser, stubObjectUrls, type FakeBrowser } from './testBridge.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('mergeViews', () => {
  it('keeps the object of a session whose view did not change, and the whole map when none did', () => {
    const a = browserView({ sessionId: 'a' });
    const b = browserView({ sessionId: 'b' });
    const old = { a, b };
    // When it was sent is not shown: a later copy of the same view is the same view.
    expect(mergeViews(old, { a: { ...a, at: 99 }, b: { ...b, viewport: { width: 1280, height: 800 } } })).toBe(old);

    const moved = { ...b, action: { id: 1, at: 5, kind: 'click' as const, label: 'Clicked "Greet"', status: 'running' as const } };
    const next = mergeViews(old, { a: { ...a }, b: moved });
    expect(next).not.toBe(old);
    expect(next.a).toBe(a);
    expect(next.b).toBe(moved);
  });

  it('sees a nested change, and drops a session that is no longer named', () => {
    const a = browserView({ sessionId: 'a', phase: 'downloading', download: { received: 1, total: 10 } });
    const more = { ...a, download: { received: 2, total: 10 } };
    expect(mergeViews({ a }, { a: more }).a).toBe(more);
    expect(mergeViews({ a }, {})).toEqual({});
  });
});

describe('the store on a page', () => {
  let fake: FakeBrowser;
  let urls: ReturnType<typeof stubObjectUrls>;
  let host: HTMLElement;
  let root: Root;
  beforeAll(() => { fake = installFakeBrowser(); });
  beforeEach(() => {
    urls = stubObjectUrls();
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    act(() => fake.push([]));
    urls.restore();
    fake.calls.length = 0;
  });

  it('redraws only the chat whose session changed', () => {
    const draws = { s1: 0, s2: 0 };
    const seen: Record<string, string> = {};
    function Probe({ id }: { id: 's1' | 's2' }) {
      const view = useBrowserView(id);
      draws[id]++;
      seen[id] = `${view?.phase ?? 'none'} ${useBrowserPresence(id)}`;
      return null;
    }
    act(() => root.render(createElement('div', null, createElement(Probe, { id: 's1' }), createElement(Probe, { id: 's2' }))));
    expect(seen).toEqual({ s1: 'none none', s2: 'none none' });

    act(() => fake.push([browserView({ sessionId: 's1' }), browserView({ sessionId: 's2', phase: 'idle' })]));
    expect(seen).toEqual({ s1: 'driving driving', s2: 'idle shown' });

    const before = { ...draws };
    act(() => fake.push([browserView({ sessionId: 's1', at: 2 }), browserView({ sessionId: 's2', phase: 'closed', at: 2 })]));
    expect(draws.s1).toBe(before.s1);
    expect(draws.s2).toBeGreaterThan(before.s2);
    expect(seen.s2).toBe('closed none');
  });

  function mountFrames(sessionId: string, active: boolean) {
    const out: { frame: ShownFrame | null } = { frame: null };
    function Probe(props: { sessionId: string; active: boolean }) {
      out.frame = useBrowserFrames(props.sessionId, props.active);
      return null;
    }
    const render = (id: string, on: boolean) => act(() => root.render(createElement(Probe, { sessionId: id, active: on })));
    render(sessionId, active);
    return { out, render };
  }

  it('keeps one frame: the last is revoked when the next arrives, and the newest when watching stops', () => {
    const { out, render } = mountFrames('s1', true);
    expect(fake.calls).toEqual(['watch s1']);
    expect(out.frame).toBeNull();

    act(() => fake.frame(browserFrame()));
    expect(out.frame).toEqual({ sessionId: 's1', url: 'blob:test/1', width: 1280, height: 800 });
    act(() => fake.frame(browserFrame({ width: 1440, height: 900 })));
    act(() => fake.frame(browserFrame({ width: 1440, height: 900 })));
    expect(out.frame).toMatchObject({ url: 'blob:test/3', width: 1440, height: 900 });
    expect([...urls.live]).toEqual(['blob:test/3']);

    render('s1', false);
    expect(fake.calls).toEqual(['watch s1', 'unwatch s1']);
    expect(fake.watching('s1')).toBe(0);
    expect(urls.live.size).toBe(0);
    expect(out.frame).toBeNull();
  });

  it('revokes the last frame when the view goes, and never shows one session a frame of another', () => {
    const { out, render } = mountFrames('s1', true);
    act(() => fake.frame(browserFrame()));
    // A frame for another session, or one with no picture or no size, is not shown.
    act(() => fake.frame(browserFrame({ sessionId: 's2' })));
    act(() => { for (const cb of [browserFrame({ data: new Uint8Array() }), browserFrame({ width: 0 }), browserFrame({ height: Number.NaN })]) fake.frame(cb); });
    expect(urls.made).toEqual(['blob:test/1']);

    render('s2', true);
    expect(out.frame).toBeNull();
    expect(urls.live.size).toBe(0);
    expect(fake.calls).toEqual(['watch s1', 'unwatch s1', 'watch s2']);

    act(() => fake.frame(browserFrame({ sessionId: 's2' })));
    expect(urls.live.size).toBe(1);
    act(() => root.unmount());
    expect(urls.live.size).toBe(0);
    expect(fake.watching('s2')).toBe(0);
    root = createRoot(host);
  });

  it('watches nothing while the window is hidden, and keeps the picture it had', () => {
    const { out } = mountFrames('s1', true);
    act(() => fake.frame(browserFrame()));
    const hide = (state: 'hidden' | 'visible') => act(() => {
      Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    hide('hidden');
    expect(fake.watching('s1')).toBe(0);
    expect(out.frame?.url).toBe('blob:test/1');
    expect([...urls.live]).toEqual(['blob:test/1']);
    hide('visible');
    expect(fake.watching('s1')).toBe(1);
    act(() => fake.frame(browserFrame()));
    expect([...urls.live]).toEqual(['blob:test/2']);
  });

  it('does nothing without a bridge', () => {
    const bridge = window.canvasBrowser;
    delete window.canvasBrowser;
    try {
      const { out } = mountFrames('s1', true);
      expect(out.frame).toBeNull();
      expect(fake.calls).toEqual([]);
    } finally { window.canvasBrowser = bridge; }
  });
});
