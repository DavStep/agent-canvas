// @vitest-environment jsdom
// The preview pane's fourth tab: there while the session has a browser to show, and the one shown
// while its agent drives it, unless the owner picked another.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { BrowserView } from '../../../shared/browser.ts';
import { PreviewPane, type PreviewPaneProps, type PreviewTab } from '../preview/PreviewPane.tsx';
import { browserView, installFakeBrowser, stubObjectUrls, type FakeBrowser } from './testBridge.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  act(() => fake.push([]));
  urls.restore();
  fake.calls.length = 0;
});

async function mount(patch: Partial<PreviewPaneProps> = {}) {
  const chosen: PreviewTab[] = [];
  const props: PreviewPaneProps = {
    handle: (views) => views, expanded: true, boardPicker: null, onCollapse: () => {}, onExpand: () => {},
    sessionId: 's1', localUrl: null, preferBrowser: true, choice: null, onChoose: (tab) => { chosen.push(tab); },
    capture: null, items: [], cwd: '/w', shown: null, follow: true, onFollow: () => {}, onPick: () => {}, agentName: 'Claude', ...patch,
  };
  const render = (next: Partial<PreviewPaneProps> = {}) => act(async () => { root.render(createElement(PreviewPane, { ...props, ...next })); });
  await render();
  const tab = (id: PreviewTab) => host.querySelector<HTMLButtonElement>(`#pv-tab-${id}`);
  return {
    chosen, render, tab,
    tabs: () => [...host.querySelectorAll('[role="tab"]')].map((t) => t.textContent),
    selected: () => host.querySelector('[role="tab"][aria-selected="true"]')?.id,
    view: () => host.querySelector<HTMLElement>('[data-testid="agent-browser"]'),
    panel: () => host.querySelector('#pv-panel')!.getAttribute('aria-label'),
    push: (views: BrowserView[]) => act(async () => { fake.push(views); }),
  };
}

describe("the preview's Agent browser tab", () => {
  it('is there only while the session has a browser to show', async () => {
    const ui = await mount();
    expect(ui.tabs()).toEqual(['Live work', 'Browser']);
    // Another session's browser, or a closed one, is not this session's tab.
    await ui.push([browserView({ sessionId: 's2' }), browserView({ phase: 'closed' })]);
    expect(ui.tab('agent')).toBeNull();

    await ui.push([browserView({ phase: 'idle' })]);
    expect(ui.tabs()).toEqual(['Live work', 'Browser', 'Agent browser']);
    // Idle between two actions: still the tab shown, so the pane does not flip while the agent thinks.
    expect(ui.selected()).toBe('pv-tab-agent');
    expect(ui.view()!.dataset.phase).toBe('idle');
    expect(fake.watching('s1')).toBe(1);

    await ui.push([]);
    expect(ui.tab('agent')).toBeNull();
    expect(ui.selected()).toBe('pv-tab-live');
    expect(fake.watching('s1')).toBe(0);
  });

  it('is the one shown while the agent has a browser open, over a printed address or a capture', async () => {
    const ui = await mount({ localUrl: 'http://localhost:5173/', capture: { id: 'c', src: 'data:image/png;base64,AA==' } });
    expect(ui.selected()).toBe('pv-tab-browser');
    for (const phase of ['downloading', 'starting', 'driving', 'asking'] as const) {
      await ui.push([browserView({ phase })]);
      expect(ui.selected(), phase).toBe('pv-tab-agent');
    }
    expect(ui.panel()).toBe('Agent browser');
    expect(ui.view()!.dataset.phase).toBe('asking');
    expect(ui.view()!.textContent).toContain('Waiting for your approval');
    // Its frames are watched while it is the tab shown, and no longer.
    expect(fake.watching('s1')).toBe(1);
    await ui.push([browserView({ phase: 'idle' })]);
    expect(ui.selected()).toBe('pv-tab-agent');
    expect(fake.watching('s1')).toBe(1);
    // The browser closed: the pane goes back to what it shows by itself.
    await ui.push([browserView({ phase: 'closed' })]);
    expect(ui.selected()).toBe('pv-tab-browser');
    expect(ui.view()).toBeNull();
    expect(fake.watching('s1')).toBe(0);
  });

  it("keeps a tab the owner picked, and shows the agent's browser when it is the one picked", async () => {
    const ui = await mount({ choice: 'live' });
    await ui.push([browserView({ phase: 'driving' })]);
    expect(ui.selected()).toBe('pv-tab-live');
    expect(ui.view()).toBeNull();

    await act(async () => { ui.tab('agent')!.click(); });
    expect(ui.chosen).toEqual(['agent']);
    await ui.render({ choice: 'agent' });
    await ui.push([browserView({ phase: 'idle' })]);
    expect(ui.selected()).toBe('pv-tab-agent');
    expect(ui.view()!.textContent).toContain("Claude's browser is idle");
    // The browser closed: the picked tab is gone, so the pane shows what it would by itself.
    await ui.push([browserView({ phase: 'closed' })]);
    expect(ui.selected()).toBe('pv-tab-live');
  });

  it('is reached with the arrow keys like the other tabs', async () => {
    const ui = await mount({ choice: 'live' });
    await ui.push([browserView({ phase: 'idle' })]);
    const key = (id: PreviewTab, k: string) => act(async () => { ui.tab(id)!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })); });
    await key('live', 'End');
    await key('live', 'ArrowLeft');
    await key('browser', 'ArrowRight');
    expect(ui.chosen).toEqual(['agent', 'agent', 'agent']);
    expect(document.activeElement).toBe(ui.tab('agent'));
    await ui.render({ choice: 'agent' });
    expect(ui.tab('agent')!.tabIndex).toBe(0);
    await key('agent', 'ArrowRight');
    expect(ui.chosen.at(-1)).toBe('live');
  });
});
