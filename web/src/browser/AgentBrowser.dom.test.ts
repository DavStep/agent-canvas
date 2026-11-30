// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserAction, BrowserView } from '../../../shared/browser.ts';
import { addressParts, AgentBrowser, downloadText, driverName } from './AgentBrowser.tsx';
import { browserFrame, browserView, installFakeBrowser, stubObjectUrls, type FakeBrowser } from './testBridge.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const action = (patch: Partial<BrowserAction> = {}): BrowserAction => ({ id: 1, at: 1, kind: 'click', label: 'Clicked "Greet"', status: 'done', ...patch });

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
  vi.restoreAllMocks();
});

function mount(view: BrowserView | null, who = 'Claude') {
  act(() => fake.push(view ? [view] : []));
  act(() => root.render(createElement(AgentBrowser, { sessionId: 's1', who })));
  const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  return {
    q,
    root: () => q('agent-browser')!,
    status: () => q('agent-browser-status')!.textContent,
    caption: () => q('agent-browser-caption')!,
    push: (next: BrowserView) => act(() => fake.push([next])),
    frame: (patch = {}) => act(() => fake.frame(browserFrame(patch))),
  };
}

describe('AgentBrowser', () => {
  it('says who has the browser, in words, for each phase', () => {
    const ui = mount(browserView({ phase: 'driving' }));
    expect(ui.root().dataset.phase).toBe('driving');
    expect(ui.status()).toBe('Claude is driving this browser');
    expect(ui.q('agent-browser-status')!.getAttribute('role')).toBe('status');
    expect(ui.caption().getAttribute('aria-live')).toBe('off');

    const says: [Partial<BrowserView>, string, string][] = [
      [{ phase: 'starting' }, 'Starting the browser', 'Starting…'],
      [{ phase: 'starting', target: 'app' }, 'Starting a separate Agent canvas', 'Starting…'],
      [{ phase: 'driving', target: 'app' }, 'Claude is driving this app', 'Nothing done yet'],
      [{ phase: 'idle', action: action() }, "Claude's browser is idle", 'Clicked "Greet"done'],
      [{ phase: 'driving', action: action({ status: 'running', label: 'Typing in "Name"' }) }, 'Claude is driving this browser', 'Typing in "Name"running'],
      [{ phase: 'driving', action: action({ status: 'failed' }) }, 'Claude is driving this browser', 'Clicked "Greet"failed'],
      [{ phase: 'asking', asking: 'Open example.com?' }, 'Waiting for your approval', 'Open example.com?Answer in the chat'],
      [{ phase: 'stopped' }, 'You stopped the browser', "You stopped the browser. The agent's calls are refused until you let it use the browser again."],
    ];
    for (const [patch, status, caption] of says) {
      ui.push(browserView(patch));
      expect(ui.root().dataset.phase).toBe(patch.phase);
      expect(ui.status()).toBe(status);
      expect(ui.caption().textContent).toBe(caption);
    }
  });

  it('names the agent it was given', () => {
    expect(mount(browserView(), 'Codex').status()).toBe('Codex is driving this browser');
    expect(driverName('claude')).toBe('Claude');
    expect(driverName('codex')).toBe('Codex');
    expect(driverName('acp', 'Gemini CLI')).toBe('Gemini CLI');
    expect(driverName('acp', null)).toBe('The agent');
    expect(driverName(undefined)).toBe('The agent');
  });

  it('Stop asks the bridge to stop this session, while the agent has the browser or it is idle', async () => {
    const ui = mount(browserView({ phase: 'driving' }));
    expect(ui.q('agent-browser-allow')).toBeNull();
    await act(async () => { ui.q('agent-browser-stop')!.click(); });
    expect(fake.calls.filter((c) => !c.includes('watch'))).toEqual(['stop s1']);
    for (const phase of ['starting', 'downloading', 'asking', 'idle'] as const) {
      ui.push(browserView({ phase }));
      expect(ui.q('agent-browser-stop'), phase).not.toBeNull();
    }
    ui.push(browserView({ phase: 'closed' }));
    expect(ui.q('agent-browser-stop')).toBeNull();
  });

  it('once stopped, offers to let the agent use it again, and a double press on Stop does not take that offer', async () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(10_000);
    const ui = mount(browserView({ phase: 'driving' }));
    const stop = ui.q('agent-browser-stop')!;
    stop.focus();
    await act(async () => { stop.click(); });
    ui.push(browserView({ phase: 'stopped' }));
    expect(ui.q('agent-browser-stop')).toBeNull();
    const allow = ui.q('agent-browser-allow')!;
    expect(allow.textContent).toBe('Let the agent use it again');
    // Stop had the focus: the button in its place takes it.
    expect(document.activeElement).toBe(allow);

    now.mockReturnValue(10_200);
    await act(async () => { allow.click(); });
    expect(fake.calls.filter((c) => !c.includes('watch'))).toEqual(['stop s1']);
    now.mockReturnValue(11_000);
    await act(async () => { allow.click(); });
    expect(fake.calls.filter((c) => !c.includes('watch'))).toEqual(['stop s1', 'allow s1']);
  });

  it('says so when Stop did not go through', async () => {
    const ui = mount(browserView({ phase: 'driving' }));
    vi.spyOn(window.canvasBrowser!, 'stop').mockRejectedValue(new Error("Error invoking remote method 'canvas:browser:stop': Error: no such session"));
    await act(async () => { ui.q('agent-browser-stop')!.click(); });
    expect(ui.caption().querySelector('[role="alert"]')!.textContent).toBe('The browser could not be stopped: no such session');
  });

  it("draws what the page says as text: never as markup, a link or a frame", () => {
    const evil = '<img src=x onerror="window.pwned=1"><script>window.pwned=1</script>';
    const ui = mount(browserView({ phase: 'driving', url: `http://localhost:5173/${evil}`, title: evil, action: action({ label: evil, status: 'running' }) }));
    ui.frame();
    expect(ui.caption().querySelector('.ab-label')!.textContent).toBe(evil);
    ui.push(browserView({ phase: 'asking', url: `javascript:${evil}`, title: evil, asking: evil, action: action({ label: evil }) }));
    expect(ui.caption().textContent).toContain(evil);
    expect(host.querySelector('.ab-where')!.textContent).toBe(`javascript:${evil}`);
    expect(host.querySelectorAll('img').length).toBe(1);
    expect(host.querySelector('[data-testid="agent-browser-frame"]')!.getAttribute('src')).toBe('blob:test/1');
    expect(host.querySelector('[data-testid="agent-browser-frame"]')!.getAttribute('alt')).toContain(evil);
    expect(host.querySelector('script, iframe, webview, object, embed, a')).toBeNull();
    expect((window as unknown as { pwned?: number }).pwned).toBeUndefined();
  });

  it('shows the newest frame in a box of its shape, whatever its size, and a placeholder before any', () => {
    const ui = mount(browserView({ phase: 'driving', viewport: { width: 1440, height: 900 } }));
    const shot = () => host.querySelector<HTMLElement>('.ab-shot')!;
    expect(ui.q('agent-browser-frame')).toBeNull();
    expect(shot().textContent).toBe('Nothing to show yet');
    expect([shot().style.getPropertyValue('--ab-w'), shot().style.getPropertyValue('--ab-h')]).toEqual(['1440', '900']);

    ui.frame({ width: 1280, height: 800 });
    const img = ui.q('agent-browser-frame') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('blob:test/1');
    expect(img.draggable).toBe(false);
    expect(img.alt).toBe('Live picture of the page Claude has open: Demo');
    expect([shot().style.getPropertyValue('--ab-w'), shot().style.getPropertyValue('--ab-h')]).toEqual(['1280', '800']);

    ui.frame({ width: 390, height: 844 });
    expect(ui.q('agent-browser-frame')).toBe(img);
    expect(img.getAttribute('src')).toBe('blob:test/2');
    expect([shot().style.getPropertyValue('--ab-w'), shot().style.getPropertyValue('--ab-h')]).toEqual(['390', '844']);
    expect([...urls.live]).toEqual(['blob:test/2']);
  });

  it('marks where the agent clicked, once for each action, and not at all while recording', () => {
    const at = action({ id: 7, status: 'running', point: { x: 0.25, y: 0.5 }, box: { x: 0.2, y: 0.45, w: 0.1, h: 0.1 } });
    const ui = mount(browserView({ phase: 'driving', action: at }));
    // No picture yet: nothing to mark.
    expect(ui.q('agent-browser-point')).toBeNull();
    ui.frame();
    const point = ui.q('agent-browser-point')!;
    expect([point.style.left, point.style.top, point.getAttribute('aria-hidden')]).toEqual(['25%', '50%', 'true']);
    const box = ui.q('agent-browser-box')!;
    expect([box.style.left, box.style.top, box.style.width, box.style.height]).toEqual(['20%', '45%', '10%', '10%']);

    // The same action, done: the same mark. A new action: a new one, so its ring plays again.
    ui.push(browserView({ phase: 'driving', action: { ...at, status: 'done' } }));
    expect(ui.q('agent-browser-point')).toBe(point);
    ui.push(browserView({ phase: 'driving', action: { ...at, id: 8, point: { x: 2, y: -1 } } }));
    const next = ui.q('agent-browser-point')!;
    expect(next).not.toBe(point);
    expect([next.style.left, next.style.top]).toEqual(['100%', '0%']);

    ui.push(browserView({ phase: 'driving', recording: true, action: { ...at, id: 9 } }));
    expect(ui.q('agent-browser-point')).toBeNull();
    expect(ui.q('agent-browser-box')).toBeNull();
    expect(ui.q('agent-browser-recording')!.textContent).toBe('Recording');
    // Idle: the last picture stays, without the marks of an action long over.
    ui.push(browserView({ phase: 'idle', action: at }));
    expect(ui.q('agent-browser-point')).toBeNull();
    expect(ui.q('agent-browser-frame')).not.toBeNull();
    expect(ui.q('agent-browser-recording')).toBeNull();
  });

  it('shows how far the first download is', () => {
    const ui = mount(browserView({ phase: 'downloading', url: null, download: { received: 43_200_000, total: 106_000_000 } }));
    expect(ui.status()).toBe('Downloading the browser');
    expect(ui.caption().textContent).toBe('Downloading the browser (first use): 43 of 106 MB');
    const bar = ui.caption().querySelector<HTMLElement>('[role="progressbar"]')!;
    expect(bar.getAttribute('aria-valuenow')).toBe('41');
    expect(Number(bar.style.getPropertyValue('--ab-done'))).toBeCloseTo(0.4075, 3);
    expect(downloadText({ received: 5_000_000, total: 0 })).toBe('Downloading the browser (first use): 5 MB');
    expect(downloadText(null)).toBe('Downloading the browser (first use)');
  });

  it('says what is driven: the address, host first, or which Agent canvas', () => {
    const ui = mount(browserView({ url: 'http://localhost:5173/games/garden/level/12/index.html?seed=4#top' }));
    const where = () => host.querySelector<HTMLElement>('.ab-where')!;
    expect(where().textContent).toBe('localhost:5173/games/garden/level/12/index.html');
    expect(where().title).toBe('http://localhost:5173/games/garden/level/12/index.html?seed=4#top');
    expect(where().querySelector('.ab-host')!.textContent).toBe('localhost:5173');
    expect(where().querySelector('.ab-path-end')!.textContent).toBe('index.html');

    expect(addressParts('https://example.com/')).toEqual({ host: 'example.com', path: '' });
    expect(addressParts('about:blank')).toEqual({ host: '', path: 'about:blank' });
    expect(addressParts(`https://${'a'.repeat(60)}.example.com/x`).host).toBe(`…${`${'a'.repeat(60)}.example.com`.slice(-47)}`);

    ui.push(browserView({ target: 'app', url: 'file:///app/index.html', app: { version: '0.2.35', build: 'dev' } }));
    expect(where().textContent).toBe('Agent canvas 0.2.35 (dev build, separate instance)');
    expect(ui.status()).toBe('Claude is driving this app');
    ui.frame({ width: 1440, height: 900 });
    expect((ui.q('agent-browser-frame') as HTMLImageElement).alt).toBe('Live picture of the separate Agent canvas Claude has open: Demo');
  });

  it('watches frames only while it is drawn', () => {
    mount(browserView());
    expect(fake.watching('s1')).toBe(1);
    act(() => root.unmount());
    expect(fake.watching('s1')).toBe(0);
    root = createRoot(host);
    mount(null);
    expect(fake.watching('s1')).toBe(0);
    expect(host.querySelector('[data-testid="agent-browser-status"]')!.textContent).toBe('No browser open');
  });
});
