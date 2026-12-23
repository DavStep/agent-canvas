// @vitest-environment jsdom
// The whole page in the DOM: a card opens its chat in a panel beside the canvas, Full screen
// gives the full layout, and Esc steps back one level at a time.
import { chooseOption, dropdownOptions } from './components/dropdownTestUtils.ts';
import { newNote } from '../../shared/boardNotes.ts';
import { newItemId } from '../../shared/boardItems.ts';
import { act, createElement, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CanvasBridge, PreviewState } from '../../shared/bridge.ts';
import type { ChatState } from '../../shared/chat.ts';
import type { Snapshot } from '../../shared/types.ts';
import { session } from './testSession.ts';
import { RunStore } from '../../server/runs/store.ts';
import { evaluate } from '../../server/runs/evaluate.ts';
import { planId } from '../../shared/runs.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SNAPSHOT: Snapshot = {
  generatedAt: 1, demo: true,
  sessions: [
    session({ id: 'one', stateSince: Date.now(), name: 'First chat', folder: 'alpha', cwd: '/work/alpha' }),
    session({ id: 'two', stateSince: Date.now(), name: 'Second chat', folder: 'alpha', cwd: '/work/alpha' }),
  ],
  layout: { version: 1, zones: [{ id: 'folder:alpha', name: 'alpha', kind: 'folder', folder: 'alpha', x: 0, y: 0, hueIndex: 0 }], assignments: {} },
  banners: { claude: null, codex: null },
};

const chatState = (id: string): ChatState => ({
  sessionId: id, provider: 'claude', owner: 'here', title: id === 'one' ? 'First chat' : 'Second chat', cwd: '/work/alpha',
  items: [{ kind: 'user', id: `${id}-u1`, text: `Hello from ${id}`, images: [], at: 0 } as unknown as ChatState['items'][number]],
  hasOlder: false, turn: 'idle',
  model: 'm', models: [{ id: 'm', label: 'Model M', isDefault: true }], mode: 'default', modes: [{ id: 'default', label: 'Ask' }],
  banner: null,
});

const NO_PAGE: PreviewState = { url: null, canGoBack: false, loading: false, error: null };

let publishSnapshot: (s: Snapshot) => void;
const newSession = vi.fn<CanvasBridge['newSession']>();
let openChat: ReturnType<typeof vi.fn<CanvasBridge['openChat']>>;
let closeChat: ReturnType<typeof vi.fn<CanvasBridge['closeChat']>>;
let preview: ReturnType<typeof vi.fn<CanvasBridge['preview']>>;
let App: typeof import('./App.tsx').App;
let isPreviewShortcut: typeof import('./chat/ChatScreen.tsx').isPreviewShortcut;
let NO_PREVIEW_TIP: string;

beforeAll(async () => {
  // jsdom lays nothing out and has no ResizeObserver; the page only needs one that never reports.
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) { this.setAttribute('open', ''); };
  openChat = vi.fn<CanvasBridge['openChat']>(async (id) => chatState(id));
  closeChat = vi.fn<CanvasBridge['closeChat']>();
  preview = vi.fn<CanvasBridge['preview']>(async () => NO_PAGE);
  // The page reads window.canvas when bridge.ts loads, so the stand-in comes first.
  (window as { canvas?: Partial<CanvasBridge> }).canvas = {
    onSnapshot: (cb) => { publishSnapshot = cb; queueMicrotask(() => cb(SNAPSHOT)); return () => {}; },
    layoutOp: async () => {}, markSeen: async () => {},
    getSettings: async () => ({ agentConnection: 'claude-login', agentKeys: { claude: false, codex: false }, openAtLogin: false,
      defaults: { claude: { model: null, effort: null }, codex: { model: null, effort: null } },
      acpAgents: [], acpPresets: [], shownModels: { claude: null, codex: null } }),
    newSession, options: async () => ({ models: [], model: null, effort: null, modes: [], mode: '' }),
    existingFolders: async (paths) => paths,
    openChat, closeChat, onChat: () => () => {},
    permissions: async () => ({ notifications: 'on' }),
    accounts: () => Promise.reject(new Error('not signed in')),
    onAccountsChanged: () => () => {},
    onOpenSession: () => () => {},
    preview, onPreview: () => () => {}, onPreviewZoom: () => () => {}, canOpenInEditor: async () => false,
  };
  ({ App } = await import('./App.tsx'));
  ({ isPreviewShortcut, NO_PREVIEW_TIP } = await import('./chat/ChatScreen.tsx'));
});

let root: Root | null = null;
beforeEach(() => {
  window.history.replaceState(null, '', '/');
  openChat.mockClear();
  closeChat.mockClear();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

async function render(strict = false) {
  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => { root!.render(strict ? createElement(StrictMode, null, createElement(App)) : createElement(App)); });
}

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const button = (label: string) => q<HTMLButtonElement>(`button[aria-label="${label}"]`);
const card = (name: string) => [...document.querySelectorAll<HTMLElement>('.card')].find((c) => c.textContent?.includes(name))!;
const click = async (el: HTMLElement | null) => { await act(async () => { el!.click(); }); };
const press = async (key: string, target: EventTarget = document.body) => {
  await act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });
};
/** Types into the composer as a person would (React listens for input events). */
async function type(text: string) {
  const field = q<HTMLTextAreaElement>('.cp-field')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

it.each([true, false])('shares one undo history across notes and images in StrictMode, image first = %s', async imageFirst => {
  await render(true);
  const place = { zone: null, x: 0, y: 0 };
  await act(async () => publishSnapshot({ ...SNAPSHOT, layout: { ...SNAPSHOT.layout,
    notes: [newNote(place)], items: [{ kind: 'image', id: newItemId(), place, width: 120, height: 120,
      name: 'cover', src: { kind: 'path', path: '/work/alpha/cover.png' } }],
  } }));
  const send = vi.spyOn(window.canvas!, 'layoutOp');
  const restore = (target: HTMLElement) => act(async () => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true, cancelable: true }));
  });
  vi.useFakeTimers();
  try {
    const kinds = imageFirst ? ['.board-image', '.board-note'] : ['.board-note', '.board-image'];
    for (const selector of kinds) await press('Delete', q(selector)!);
    expect(document.querySelectorAll('.undo-toast')).toHaveLength(1);
    expect(q('.undo-toast')!.textContent).toContain(imageFirst ? 'Note deleted' : 'Image removed');
    await restore(document.body.appendChild(document.createElement('textarea')));
    expect(send).toHaveBeenCalledTimes(2);
    await restore(document.body);
    await click(q('.undo-toast .menu-btn'));
    expect(send.mock.calls.map(([op]) => op.type)).toEqual(imageFirst
      ? ['removeItem', 'removeNote', 'addNote', 'addItem'] : ['removeNote', 'removeItem', 'addItem', 'addNote']);
    await press('Delete', q('.board-note')!);
    act(() => vi.advanceTimersByTime(30000));
    expect(q('.undo-toast')).toBeNull();
    await restore(document.body);
    expect(send).toHaveBeenCalledTimes(5);
  } finally {
    vi.useRealTimers();
    send.mockRestore();
  }
});

it('reloads collapsed directories on reopen and ignores an older listing that resolves last', async () => {
  const listing = (name: string, kind: 'file' | 'dir' = 'file') => ({
    entries: [{ name, kind, size: 1, ignored: false }], truncated: false,
  });
  let finish!: (value: ReturnType<typeof listing>) => void;
  const older = new Promise<ReturnType<typeof listing>>(resolve => { finish = resolve; });
  const children = vi.fn().mockResolvedValueOnce(listing('old.txt')).mockResolvedValueOnce(listing('new.txt'))
    .mockReturnValueOnce(older).mockResolvedValueOnce(listing('latest.txt'));
  window.canvas!.listFiles = async (_, dir) => dir ? children() : listing('src', 'dir');
  await render();
  await click(q('.zone-files'));
  const toggle = () => click(q('[data-path="src"]'));
  const reload = () => click(button('Reload files'));
  await toggle();
  await toggle();
  await reload();
  await toggle();
  expect(q('[data-path="src/new.txt"]')).not.toBeNull();
  await reload();
  await reload();
  await act(async () => finish(listing('stale.txt')));
  expect(q('[data-path="src/latest.txt"]')).not.toBeNull();
  expect(q('[data-path="src/stale.txt"]')).toBeNull();
});

it('opens a project mind board from its zone and keeps Escape inside the editor', async () => {
  const read = vi.fn<CanvasBridge['readMindBoard']>().mockResolvedValue({
    version: 1, id: 'route', name: 'Route review', nodes: [{ id: 'idea', text: 'A route', x: 50, y: 60 }], connections: [],
  });
  Object.assign(window.canvas!, {
    listFiles: async () => ({ entries: [], truncated: false }),
    listMindBoards: async () => [{ id: 'route', name: 'Route review' }], readMindBoard: read,
  });
  await render();
  await click(q('.zone-files'));
  await click(q('#ex-tab-Boards'));
  await act(async () => { q('.mb-entry')!.click(); await vi.dynamicImportSettled(); });
  expect(read).toHaveBeenCalledWith('/work/alpha', 'route');
  const editor = q<HTMLDialogElement>('dialog.mb-editor');
  expect(editor?.open).toBe(true);
  expect(editor?.querySelector('[data-mind-node="idea"]')?.textContent).toContain('A route');
  await press('Escape', editor!);
  expect(q('dialog.mb-editor')).toBeNull();
  expect(q('#ex-tab-Boards')?.getAttribute('aria-selected')).toBe('true');
  expect(openChat).not.toHaveBeenCalled();
});

describe('who is working, by zone', () => {
  beforeEach(() => { Object.assign(window.canvas!, { projectChat: async () => null }); });
  afterEach(() => localStorage.clear());
  const at = (id: string, folder: string, more: Partial<Snapshot['sessions'][number]> = {}) =>
    session({ id, name: id, folder, cwd: `/work/${folder}`, state: 'working', ...more });
  const zone = (folder: string, i: number) => ({ id: `folder:${folder}`, name: folder, kind: 'folder' as const, folder, x: i * 900, y: 0, hueIndex: i });
  const layout: Snapshot['layout'] = { version: 1, assignments: { moved: 'mine' }, zones: [
    zone('alpha', 0), zone('beta', 1), { ...zone('quiet', 2), path: '/work/quiet' }, { ...zone('gone', 3), hiddenAt: 1 },
    { id: 'mine', name: 'Mine', kind: 'custom', folder: null, x: 3600, y: 0, hueIndex: 4 },
  ] };
  const sessions = [
    at('claude', 'alpha'), at('codex', 'alpha', { provider: 'codex' }), at('acp', 'beta', { provider: 'acp' }),
    at('lead', 'alpha', { state: 'idle' }), at('second', 'alpha'), at('moved', 'alpha'), at('back', 'gone'),
    at('approval', 'beta', { state: 'needs_you', need: 'permission' }), at('question', 'beta', { state: 'needs_you', need: 'question' }),
    at('cut', 'beta', { state: 'needs_you', need: 'interrupted' }), at('unread', 'beta', { state: 'unknown' }),
  ];
  const snapshot: Snapshot = { ...SNAPSHOT, sessions, layout, projectChats: { '/work/alpha': 'lead' },
    projectConversations: [{ id: 'second', folder: '/work/alpha', connection: 'codex-login', profile: 'm|high' }] };
  const show = (s: Partial<Snapshot>) => act(async () => publishSnapshot({ ...snapshot, ...s }));
  /** Working per zone as each place says it. All must agree, and add up to the top bar. */
  const counts = () => {
    const picker = (sel: string) => Object.fromEntries(dropdownOptions(q(sel)!).map(row =>
      [row.value, Number(row.querySelector('.option-working')!.textContent)]));
    const board = picker('button.board-zone-picker');
    expect(picker('button.rail-filter')).toEqual(board);
    const { '': total, ...zones } = board;
    for (const [id, n] of Object.entries(zones)) {
      const el = q(`[data-zone-id="${id}"]`)!;
      expect(Number(el.querySelector('.zone-working')?.textContent ?? 0)).toBe(n);
      expect(el.querySelector('.zone-label')!.getAttribute('aria-label')!.includes(`, ${n} working,`)).toBe(n > 0);
    }
    expect([...document.querySelectorAll('.board-total')].at(-1)!.textContent).toBe(`${total} working`);
    expect(Object.values(zones).reduce((a, b) => a + b, 0)).toBe(total);
    return zones;
  };

  it('counts every provider, linked checkout and second orchestrator once, in its own zone', async () => {
    await render();
    await show({});
    expect(counts()).toEqual({ 'folder:alpha': 3, 'folder:beta': 1, 'folder:quiet': 0, 'folder:gone': 1, mine: 1 });
    const row = dropdownOptions(q('button.board-zone-picker')!).find(r => r.value === 'folder:alpha')!;
    // Secondary orchestrators count in both figures even without a separate tile.
    expect(row.ariaLabel ?? row.getAttribute('aria-label')).toBe('alpha, 3 working, 4 sessions');
    expect(row.querySelector('small')!.textContent).toBe('4');
    expect(q('[data-zone-id="folder:alpha"] .zone-label .n')?.textContent).toBe('4 sessions');
    expect(q('[data-zone-id="folder:quiet"] .zone-working')).toBeNull();
    // A tab reaches into the zone above, so a lower zone always lies over a higher one.
    await show({ layout: { ...layout, zones: layout.zones.map((z, i) => ({ ...z, x: 0, y: (9 - i) * 700 })) } });
    const zones = [...document.querySelectorAll<HTMLElement>('.zone')];
    const y = (el: HTMLElement) => parseFloat(el.style.translate.split(' ')[1]!), depth = (el: HTMLElement) => Number(el.style.getPropertyValue('--zone-depth'));
    expect([...zones].sort((a, b) => depth(a) - depth(b))).toEqual([...zones].sort((a, b) => y(a) - y(b)));
    expect(zones.every(el => depth(el) < 0)).toBe(true);
  });

  it('keeps a project with just a secondary orchestrator reachable and includes it in both totals', async () => {
    await render();
    await show({ sessions: [at('second', 'alpha')] });
    expect(counts()['folder:alpha']).toBe(1);
    for (const picker of ['button.board-zone-picker', 'button.rail-filter']) {
      const row = dropdownOptions(q(picker)!).find(r => r.value === 'folder:alpha')!;
      expect(row.getAttribute('aria-label')).toBe('alpha, 1 working, 1 session');
    }
    await chooseOption(q('button.board-zone-picker')!, 'folder:alpha');
    expect(q('.sessions-summary .counts')?.textContent).toContain('1 session·1 working');
    await show({ sessions: [at('second', 'alpha', { state: 'idle' })] });
    expect(q('.sessions-summary .counts')?.textContent).toContain('1 session·0 working');
    expect(q('.rail-row')?.title).toBe('second');
  });

  it('drops a session that finishes, stops, asks, is archived or goes away, on that snapshot', async () => {
    await render();
    await show({});
    const change = (id: string, more: Partial<Snapshot['sessions'][number]>) => sessions.map(s => s.id === id ? { ...s, ...more } : s);
    for (const more of [{ state: 'idle' }, { state: 'needs_you', need: 'reply' }, { state: 'needs_you', need: 'interrupted' },
      { state: 'needs_you', need: 'permission' }, { state: 'unknown' }] as const) {
      await show({ sessions: change('codex', more) });
      expect(counts()['folder:alpha']).toBe(2);
      await show({});
      expect(counts()['folder:alpha']).toBe(3);
    }
    await show({ layout: { ...layout, archivedChats: { claude: 'claude' } } });
    expect(counts()['folder:alpha']).toBe(2);
    await show({ sessions: sessions.filter(s => s.id !== 'acp') });
    expect(counts()['folder:beta']).toBe(0);
    await show({ sessions: sessions.map(s => ({ ...s, state: 'idle' as const })) });
    expect(Object.values(counts()).every(n => n === 0)).toBe(true);
    expect(q('.zone-working')).toBeNull();
  });

  it('says the same number inside a zone, and lists each session behind it', async () => {
    await render();
    await show({});
    await chooseOption(q('button.board-zone-picker')!, 'folder:alpha');
    expect([...document.querySelectorAll('.board-total')].at(-1)!.textContent).toBe('3 working');
    expect(document.querySelectorAll('#running-sessions [role="menuitem"]')).toHaveLength(3);
    expect([...document.querySelectorAll('.rail-group')].find(g => g.querySelector('h2')?.textContent?.includes('Working'))
      ?.querySelectorAll('.rail-row')).toHaveLength(3);
    expect(q('.zone.is-bare .zone-working')).toBeNull();
    await chooseOption(q('button.board-zone-picker')!, '');
  });

  it('sizes the tabs in steps, writing the board only when a step is crossed', async () => {
    await render();
    await show({});
    const board = q('.board')!, scale = () => Number(/scale\(([^)]+)\)/.exec(board.style.transform)![1]);
    const seen = new Set<string>();
    let writes = 0;
    const observer = new MutationObserver(list => { writes += list.length; });
    observer.observe(board, { attributes: true, attributeFilter: ['data-tab-step'] });
    await act(async () => {
      for (let i = 0; i < 90; i++) {
        q('.workspace')!.dispatchEvent(new WheelEvent('wheel', { deltaY: 3, ctrlKey: true, cancelable: true }));
        const k = scale();
        expect(board.dataset.tabStep).toBe(String([.85, .7, .58, .48, .4, .34, 0].findIndex(least => k >= least)));
        seen.add(board.dataset.tabStep!);
      }
    });
    observer.disconnect();
    expect(seen.has('6')).toBe(true);
    expect(writes).toBeLessThanOrEqual(6);
  });
});

describe('the chat panel', () => {
  it('pins and opens the registered orchestrator even when its predecessor still has an unfinished plan', async () => {
    await render();
    const folder = '/work/alpha';
    const plans = ['one', 'two'].map(owner => ({
      owner, title: `Plan by ${owner}`, createdAt: 1, updatedAt: 1,
      steps: [{ id: '1', title: 'Missing worker', chat: 'absent' }],
    }));
    const show = (owner: string, listed = plans) => act(async () => publishSnapshot({
      ...SNAPSHOT, projectChats: { [folder]: owner }, plans: listed,
    }));
    const title = () => q('.orchestrator-card .orch-plan-title')?.textContent;
    await show('one');
    expect(title()).toBe('Plan by one');
    await show('two');
    expect(title()).toBe('Plan by two');
    expect(q('.orchestrator-card .orch-plan-count')?.textContent).toBe('0 of 1');
    await click(q('.orchestrator-open'));
    expect(openChat.mock.calls.at(-1)?.[0]).toBe('two');
    await show('two', [plans[0]!]);
    expect(title()).toBeUndefined();
  });

  it('updates a card title without measuring other card positions, then measures a moved zone', async () => {
    await render();
    const neighbor = card('Second chat');
    const left = vi.fn(() => 0);
    Object.defineProperty(neighbor, 'offsetLeft', { configurable: true, get: left });
    const snapshot = structuredClone(SNAPSHOT);
    snapshot.sessions[0]!.name = 'Renamed chat';
    await act(async () => publishSnapshot(snapshot));
    expect(card('Renamed chat')).toBeDefined();
    expect(left).not.toHaveBeenCalled();
    const moved = structuredClone(snapshot);
    moved.layout.zones[0]!.x = 80;
    await act(async () => publishSnapshot(moved));
    expect(left).toHaveBeenCalled();
  });

  it('a card click opens the chat in a panel beside the canvas, which stays usable', async () => {
    await render();
    await click(card('First chat'));
    const panel = q('.chat-screen');
    expect(panel?.classList.contains('is-panel')).toBe(true);
    expect(panel?.querySelector('.cs-heading h1')?.textContent).toBe('First chat');
    expect(panel?.querySelector('.thread')?.textContent).toContain('Hello from one');
    expect(panel?.querySelector('.cp-field')).not.toBeNull();
    // One row like the agent's: More, Full screen, then Close at the right end.
    const full = button('Full screen')!;
    expect(full.title).toBe('Full screen');
    expect(full.nextElementSibling).toBe(button('Close chat'));
    expect(full.parentElement?.lastElementChild).toBe(button('Close chat'));
    expect(button('More')!.compareDocumentPosition(full) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // No rail, no preview, and the canvas is neither covered nor inert.
    expect(q('.chat-screen .rail')).toBeNull();
    expect(q('.cs-preview')).toBeNull();
    expect(q('.workspace')?.closest('[inert]')).toBeNull();
    expect(q('.workspace')?.closest('[aria-hidden="true"]')).toBeNull();
    expect(q('.app')?.classList.contains('has-panel')).toBe(true);
    expect(q('.app')?.classList.contains('is-under')).toBe(false);
    // The selected card keeps its look; the hash names the chat.
    expect(card('First chat').classList.contains('is-selected')).toBe(true);
    expect(window.location.hash).toBe('#one');
  });

  it('opens New session on an empty drop and follows the linked card into its live chat', async () => {
    const store = await RunStore.load(null);
    const publish = () => publishSnapshot({ ...SNAPSHOT, runs: evaluate({
      runs: store.runs(), sessions: SNAPSHOT.sessions, maxRunning: {}, now: Date.now(),
    }).views });
    newSession.mockImplementationOnce(async ({ text, images, ...settings }, after) => {
      const run = store.queue({ target: { kind: 'new', ...settings, title: null }, after: [after!], prompt: text, by: 'owner' });
      publish();
      return planId(run.id);
    });
    await render();
    const pointer = (el: Element, name: string) => act(() => {
      el.dispatchEvent(new PointerEvent(name, { pointerId: 1, isPrimary: true, bubbles: true, button: 0 }));
    });
    pointer(card('First chat'), 'pointerover');
    const port = q<HTMLButtonElement>('.link-port')!;
    port.setPointerCapture = vi.fn();
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => q('.workspace') });
    try {
      pointer(port, 'pointerdown');
      pointer(port, 'pointerup');
    } finally {
      Reflect.deleteProperty(document, 'elementFromPoint');
    }
    expect(q('dialog[open]')?.textContent).toContain('after “First chat” finishes');
    await type('Run the login tests');
    await click(q('dialog .ns-start'));
    const [run] = store.runs();
    expect(run?.after).toEqual(['one']);
    const waiting = q('.chat-screen');
    expect(waiting?.querySelector('.thread')?.textContent).toContain('Run the login tests');
    expect(waiting?.querySelector('[role=status]')?.textContent).toContain('First chat');
    expect(q(`.card[data-card-id="${planId(run!.id)}"]`)).not.toBeNull();
    expect(q(`.link-line[data-from="one"][data-to="${planId(run!.id)}"]`)).not.toBeNull();
    expect(openChat).not.toHaveBeenCalled();

    await act(async () => { await store.markStarted(run!.id, 'live'); publish(); });
    expect(openChat.mock.calls).toEqual([['live']]);
    expect(window.location.hash).toBe('#live');
    expect(q('.chat-screen .thread')?.textContent).toContain('Hello from live');
  });

  it('pans and zooms beside an open chat without measuring card positions', async () => {
    await render();
    await click(card('First chat'));
    const workspace = q('.workspace')!;
    const board = q('.board')!;
    const before = board.style.transform;
    const positions = vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get');
    try {
      for (const ctrlKey of [false, true]) {
        await act(async () => {
          workspace.dispatchEvent(new WheelEvent('wheel', { deltaY: 8, ctrlKey, cancelable: true }));
        });
      }
      expect(board.style.transform).not.toBe(before);
      expect(positions).not.toHaveBeenCalled();
      expect(q('.chat-screen .cs-heading h1')?.textContent).toBe('First chat');
    } finally {
      positions.mockRestore();
    }
  });

  it('paints a burst of pan input once and keeps every delta', async () => {
    await render();
    const workspace = q('.workspace')!, board = q('.board')!;
    const initial = board.style.transform;
    const translation = /translate\(([-.\d]+)px(?:, ([-.\d]+)px)?\)/;
    const before = translation.exec(initial)!;
    let writes = 0;
    const observer = new MutationObserver(records => { writes += records.length; });
    observer.observe(board, { attributes: true, attributeFilter: ['style'] });
    try {
      await act(async () => {
        for (let i = 0; i < 12; i++) {
          workspace.dispatchEvent(new WheelEvent('wheel', { deltaX: 3, deltaY: -2, cancelable: true }));
        }
        await new Promise(requestAnimationFrame);
      });
      expect(writes).toBe(1);
      const after = translation.exec(board.style.transform)!;
      expect(Number(after[1])).toBeCloseTo(Number(before[1]) - 36);
      expect(Number(after[2])).toBeCloseTo(Number(before[2] ?? 0) + 24);
    } finally {
      observer.disconnect();
    }
  });

  it('reuses the painted grid during a pinch and keeps its spacing and zoom readout exact', async () => {
    await render();
    const workspace = q('.workspace')!, grid = q('.workspace-grid')!, board = q('.board')!;
    const readout = q('button[title="Reset zoom to 100%"]')!;
    const label = readout.firstChild;
    const painted = new Set<string>();
    const scale = (el: HTMLElement) => Number(/scale\(([^)]+)\)/.exec(el.style.transform)?.[1]);
    await act(async () => {
      for (let i = 0; i < 60; i++) {
        workspace.dispatchEvent(new WheelEvent('wheel', { deltaY: -.2, ctrlKey: true, cancelable: true }));
        painted.add(grid.style.backgroundSize);
        const zoom = scale(board);
        expect(board.hasAttribute('data-distant')).toBe(zoom < .5);
        expect(parseFloat(grid.style.backgroundSize) * scale(grid)).toBeCloseTo(20 * zoom * (zoom < .5 ? 2 : 1), 3);
        expect(readout.firstChild).toBe(label);
        expect(readout.textContent).toBe(`${Math.round(zoom * 100)}%`);
        expect(readout.getAttribute('aria-label')).toBe(`Zoom ${readout.textContent}, reset to 100%`);
      }
    });
    expect(painted.size).toBeLessThanOrEqual(3);
  });

  it('another card switches the panel; empty canvas leaves it open', async () => {
    await render();
    await click(card('First chat'));
    await click(card('Second chat'));
    expect(q('.chat-screen .cs-heading h1')?.textContent).toBe('Second chat');
    expect(q('.chat-screen')?.classList.contains('is-panel')).toBe(true);
    await click(q('.workspace'));
    expect(q('.chat-screen')).not.toBeNull();
  });

  it('Full screen gives the rail and the preview; Exit full screen returns to the panel without reopening the chat', async () => {
    await render();
    await click(card('First chat'));
    await type('half a thought');
    await click(button('Full screen'));
    const screen = q('.chat-screen')!;
    expect(screen.classList.contains('is-full')).toBe(true);
    expect(q('.chat-screen .rail')).not.toBeNull();
    expect(q('.cs-preview')).not.toBeNull();
    expect(button('Back to canvas')).not.toBeNull();
    expect(button('Full screen')).toBeNull();
    const exit = button('Exit full screen')!;
    expect(exit.title).toBe('Exit full screen');
    expect(exit.parentElement?.lastElementChild).toBe(exit);
    // The canvas underneath is out of reach while the chat fills the window.
    expect(q('.workspace')?.closest('[inert]')).not.toBeNull();

    await click(exit);
    expect(q('.chat-screen')?.classList.contains('is-panel')).toBe(true);
    expect(q('.chat-screen .rail')).toBeNull();
    expect(q('.cs-preview')).toBeNull();
    // One open for the whole visit, no close, and the draft is still there.
    expect(openChat).toHaveBeenCalledTimes(1);
    expect(closeChat).not.toHaveBeenCalled();
    expect(q<HTMLTextAreaElement>('.cp-field')?.value).toBe('half a thought');
  });

  it('exposes preview options on demand and collapses them without losing the browser', async () => {
    await render();
    await click(card('First chat'));
    await click(button('Full screen'));
    const toggle = button('Preview controls')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(q('#pv-views')!.hidden).toBe(true);
    await click(toggle);
    await click(q('#pv-tab-browser'));
    const frame = q('.pv-frame')!;
    expect(frame).not.toBeNull();
    expect(q('#pv-options')!.hidden).toBe(false);
    await press('Escape', toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(q('#pv-options')!.hidden).toBe(true);
    expect(q('.pv-frame')).toBe(frame);
    expect(q('.chat-screen.is-full')).not.toBeNull();
  });

  it('adds a preview inside a project board and restores it after reopening the canvas', async () => {
    await render();
    await click(card('First chat'));
    await click(button('Full screen'));
    await click(button('Preview controls'));
    const picker = q<HTMLButtonElement>('[role="combobox"][aria-label="Add to board"]')!;
    await chooseOption(picker, 'folder:alpha');
    const saved = '.zone[data-zone-id="folder:alpha"] .pv-board';
    expect(q(saved)).not.toBeNull();
    await act(async () => { root!.unmount(); });
    window.history.replaceState(null, '', '/');
    await render();
    expect(q(saved)).not.toBeNull();
    await click(button('Collapse board preview'));
    expect(q(saved)).toBeNull();
    await click(button('Open preview for First chat'));
    expect(q(saved)).not.toBeNull();
    await click(button('Collapse board preview'));
    await click(button('Remove preview for First chat from board'));
    expect(q('.board-preview')).toBeNull();
  });

  it('expands just the preview and returns to the same view with controls reachable', async () => {
    await render();
    await click(card('First chat'));
    await click(button('Full screen'));
    await click(button('Preview controls'));
    await click(q('#pv-tab-browser'));
    await click(button('Expand preview'));
    expect(q('dialog[open] .pv-frame')).not.toBeNull();
    expect(q('#pv-options')!.hidden).toBe(true);
    await click(button('Return to panel'));
    expect(q('dialog.preview-full-view')).toBeNull();
    expect(q('.preview-slot .pv-frame')).not.toBeNull();
    expect(document.activeElement).toBe(button('Preview controls'));
  });

  it('Esc in full screen goes to the panel; Esc in the panel closes the chat', async () => {
    await render();
    await click(card('First chat'));
    await click(button('Full screen'));
    await press('Escape');
    expect(q('.chat-screen')?.classList.contains('is-panel')).toBe(true);
    await press('Escape');
    expect(q('.chat-screen')).toBeNull();
    expect(closeChat).toHaveBeenCalledWith('one');
    expect(window.location.hash).toBe('');
  });

  it('Esc typed in the composer is the field\'s own', async () => {
    await render();
    await click(card('First chat'));
    await press('Escape', q('.cp-field')!);
    expect(q('.chat-screen')).not.toBeNull();
  });

  it('the full-screen choice lasts while switching chats, and each new open starts as a panel', async () => {
    await render();
    await click(card('First chat'));
    await click(button('Full screen'));
    await click([...document.querySelectorAll<HTMLElement>('.is-full .rail-row')].find((r) => r.textContent?.includes('Second chat'))!);
    expect(q('.chat-screen .cs-heading h1')?.textContent).toBe('Second chat');
    expect(q('.chat-screen')?.classList.contains('is-full')).toBe(true);
    // "Back to canvas" closes the chat outright.
    await click(button('Back to canvas'));
    expect(q('.chat-screen')).toBeNull();
    await click(card('First chat'));
    expect(q('.chat-screen')?.classList.contains('is-panel')).toBe(true);
    await click(button('Close chat'));
    expect(q('.chat-screen')).toBeNull();
  });

  it('full screen keeps the resizable rail and preview columns; the panel has neither handle', async () => {
    await render();
    await click(card('First chat'));
    expect(q('.cs-resize')).toBeNull();
    expect(q('.chat-screen')?.style.getPropertyValue('--rail-w')).toBe('');
    await click(button('Full screen'));
    const screen = q('.chat-screen')!;
    expect(q('[role="separator"][aria-label="Resize sessions list"]')).not.toBeNull();
    expect(q('[role="separator"][aria-label="Resize preview"]')).not.toBeNull();
    expect(q('[aria-label="Resize chat panel"]')).toBeNull();
    expect(screen.style.getPropertyValue('--rail-w')).toMatch(/^\d+px$/);
    expect(screen.style.getPropertyValue('--preview-w')).toMatch(/^\d+px$/);
    // The rail handle's arrow keys widen the rail in full screen.
    const before = Number.parseInt(screen.style.getPropertyValue('--rail-w'), 10);
    await press('ArrowRight', q('.cs-resize.is-rail')!);
    expect(Number.parseInt(screen.style.getPropertyValue('--rail-w'), 10)).toBe(before + 16);
    await press('ArrowLeft', q('.cs-resize.is-rail')!);
    await click(button('Exit full screen'));
    expect(q('.cs-resize')).toBeNull();
  });

  it('opening, switching and closing a chat are history steps; panel ↔ full screen is not', async () => {
    await render();
    const start = window.history.length;
    await click(card('First chat'));
    expect(window.history.length).toBe(start + 1);
    await click(button('Full screen'));
    await click(button('Exit full screen'));
    expect(window.history.length).toBe(start + 1);
    await click(card('Second chat'));
    expect(window.history.length).toBe(start + 2);
    expect(window.location.hash).toBe('#two');
    await click(button('Close chat'));
    expect(window.history.length).toBe(start + 3);
    expect(window.location.hash).toBe('');
    expect(q('.chat-screen')).toBeNull();
  });

  it('the mouse\'s Back on a chat the window opened on (nothing before it) closes the chat', async () => {
    window.history.replaceState(null, '', '/#one');
    await render();
    expect(q('.chat-screen .cs-heading h1')?.textContent).toBe('First chat');
    await click(button('Full screen'));
    await act(async () => { window.dispatchEvent(new MouseEvent('mouseup', { button: 3, cancelable: true })); });
    expect(q('.chat-screen')).toBeNull();
    expect(window.location.hash).toBe('');
    // The next open is the panel again.
    await click(card('First chat'));
    expect(q('.chat-screen')?.classList.contains('is-panel')).toBe(true);
  });

  it('the panel\'s width comes from the remembered drag, and the default otherwise', async () => {
    window.localStorage.removeItem('agent-canvas:panel-width');
    await render();
    await click(card('First chat'));
    expect(q('.app')?.style.getPropertyValue('--panel-w')).toBe('390px');
    const edge = q('[role="separator"][aria-label="Resize chat panel"]')!;
    expect(edge).not.toBeNull();
    // The keyboard moves the edge too: left widens the panel.
    await press('ArrowLeft', edge);
    const w = Number.parseInt(q('.app')!.style.getPropertyValue('--panel-w'), 10);
    expect(w).toBeGreaterThanOrEqual(380);
    expect(window.localStorage.getItem('agent-canvas:panel-width')).toBe(String(w));
    act(() => root?.unmount());
    root = null;
    document.body.innerHTML = '';
    await render();
    await click(card('First chat'));
    expect(q('.app')?.style.getPropertyValue('--panel-w')).toBe(`${w}px`);
    window.localStorage.removeItem('agent-canvas:panel-width');
  });
});

describe('the header\'s preview toggle', () => {
  /** A chat whose turn is running: it has live work to show. */
  const working = (id: string): ChatState => ({ ...chatState(id), turn: 'running' });
  const toggle = () => q<HTMLButtonElement>('.chat-screen .cs-window button[aria-label="Preview"]')!;
  const shortcut = async () => {
    await act(async () => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'P', metaKey: true, shiftKey: true, bubbles: true, cancelable: true })); });
  };
  afterEach(() => { openChat.mockImplementation(async (id) => chatState(id)); });

  it('leads the header\'s icons, and is dimmed with its reason while the chat has nothing to show', async () => {
    await render();
    await click(card('First chat'));
    const t = toggle();
    expect(t.nextElementSibling).toBe(button('More'));
    expect(t.getAttribute('aria-pressed')).toBe('false');
    expect(t.getAttribute('aria-disabled')).toBe('true');
    expect(t.title).toBe(NO_PREVIEW_TIP);
    await click(t);
    await shortcut();
    expect(q('.preview-window')).toBeNull();
    expect(t.getAttribute('aria-pressed')).toBe('false');
  });

  it('starts collapsed; a press opens the preview beside the chat, another closes it, and a quick double press leaves nothing behind', async () => {
    openChat.mockImplementation(async (id) => working(id));
    await render();
    await click(card('First chat'));
    expect(q('.preview-window')).toBeNull();
    const t = toggle();
    expect(t.getAttribute('aria-disabled')).toBeNull();
    expect(t.title).toBe('Show preview (⇧⌘P)');

    await click(t);
    expect(q('.preview-window.pv-right')).not.toBeNull();
    expect(toggle().getAttribute('aria-pressed')).toBe('true');
    expect(toggle().title).toBe('Hide preview (⇧⌘P)');

    await click(toggle());
    expect(q('.preview-window')).toBeNull();
    expect(toggle().getAttribute('aria-pressed')).toBe('false');

    // Presses in quick succession (each its own event, as a person's are).
    await click(toggle()); await click(toggle());
    expect(q('.preview-window')).toBeNull();
    expect(toggle().getAttribute('aria-pressed')).toBe('false');
    await click(toggle()); await click(toggle()); await click(toggle());
    expect(document.querySelectorAll('.preview-window')).toHaveLength(1);
    expect(toggle().getAttribute('aria-pressed')).toBe('true');
  });

  it('⇧⌘P toggles it too, and the pane\'s own × closes it and releases the button', async () => {
    openChat.mockImplementation(async (id) => working(id));
    await render();
    await click(card('First chat'));
    await shortcut();
    expect(q('.preview-window.pv-right')).not.toBeNull();
    await shortcut();
    expect(q('.preview-window')).toBeNull();
    await click(toggle());
    await click(q('.preview-window button[aria-label="Hide preview"]'));
    expect(q('.preview-window')).toBeNull();
    expect(toggle().getAttribute('aria-pressed')).toBe('false');
  });

  it('is per session: another chat opens collapsed, and the first keeps its choice for this run', async () => {
    openChat.mockImplementation(async (id) => working(id));
    await render();
    await click(card('First chat'));
    await click(toggle());
    expect(q('.preview-window')).not.toBeNull();
    await click(card('Second chat'));
    expect(q('.chat-screen .cs-heading h1')?.textContent).toBe('Second chat');
    expect(q('.preview-window')).toBeNull();
    expect(toggle().getAttribute('aria-pressed')).toBe('false');
    await click(card('First chat'));
    expect(q('.preview-window.pv-right')).not.toBeNull();
    expect(toggle().getAttribute('aria-pressed')).toBe('true');
  });

  it('full screen has its own preview column and no toggle; the agent\'s panel has none either', async () => {
    openChat.mockImplementation(async (id) => working(id));
    await render();
    await click(card('First chat'));
    await click(button('Full screen'));
    expect(q('.cs-preview')).not.toBeNull();
    expect(q('.chat-screen button[aria-label="Preview"]')).toBeNull();
  });
});

describe('isPreviewShortcut', () => {
  const key = (k: Partial<{ key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }>) =>
    ({ key: 'p', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...k });
  it('is ⇧⌘P only', () => {
    expect(isPreviewShortcut(key({ key: 'P', metaKey: true, shiftKey: true }))).toBe(true);
    expect(isPreviewShortcut(key({ key: 'p', metaKey: true, shiftKey: true }))).toBe(true);
    expect(isPreviewShortcut(key({ metaKey: true }))).toBe(false);
    expect(isPreviewShortcut(key({ ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(isPreviewShortcut(key({ metaKey: true, shiftKey: true, altKey: true }))).toBe(false);
  });
});

it('routes background commands through AG-UI without changing chat, draft, selection, camera or preview', async () => {
  const { createAguiHub } = await import('../../server/agui/hub.ts');
  const { CANVAS_TOOLS } = await import('../../server/agent/tools.ts');
  const { canvasToolsStdio } = await import('../../server/agent/toolsMcp.ts');
  const { connect } = await import('node:net');
  const { createInterface } = await import('node:readline');
  const { applyLayoutOp } = await import('../../shared/layoutOps.ts');
  let push: ((e: import('../../shared/agui/events.ts').AguiEvent) => void) | undefined;
  const hub = createAguiHub({ send(e) { push?.(e); return !!push; } });
  window.canvasAgui = {
    onEvent(cb) { push = cb; return () => { push = undefined; }; },
    report: () => {}, answer: hub.answer,
  };
  let snapshot = structuredClone(SNAPSHOT);
  const api = { background: {
    snapshot: () => snapshot, flags: (args: Record<string, unknown>) => hub.request('chat_flags', args),
    applyLayout(op: import('../../shared/types.ts').LayoutOp) {
      snapshot = { ...snapshot, layout: applyLayoutOp(snapshot.layout, op) };
      publishSnapshot(snapshot);
    },
  } } as import('../../server/agent/tools.ts').CanvasApi;
  const server = canvasToolsStdio(CANVAS_TOOLS, api);
  const socket = connect(server.args[1]!);
  const replies = createInterface({ input: socket })[Symbol.asyncIterator]();
  let seq = 0;
  const request = async (method: string, params = {}) => {
    socket.write(JSON.stringify({ jsonrpc: '2.0', id: ++seq, method, params }) + '\n');
    return JSON.parse((await replies.next()).value!).result;
  };
  const call = async (name: string, args: Record<string, unknown>) => {
    let text = '';
    await act(async () => {
      const result = await request('tools/call', { name, arguments: args });
      text = result.content[0].text;
      expect(result.isError, text).toBe(false);
    });
    return JSON.parse(text);
  };
  try {
    await request('initialize');
    expect((await request('tools/list')).tools).toContainEqual(expect.objectContaining({ name: 'set_chat_flags' }));
    await render();
    await click(card('First chat'));
    await type('Unsaved draft');
    const field = q<HTMLTextAreaElement>('.cp-field')!;
    field.focus();
    field.setSelectionRange(2, 8);
    const camera = q('.board')!.style.transform;
    const before = [openChat, closeChat, preview].map(f => f.mock.calls.length);
    const clipboard = vi.fn();
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: clipboard, write: clipboard } });
    try {
      const flags = { id: 'two', pinned: true, attention: true };
      expect(await call('set_chat_flags', flags)).toMatchObject(flags);
      expect(await call('set_chat_flags', flags)).toMatchObject({ changed: false });
      expect(JSON.parse(localStorage.getItem('agent-canvas.conversation-order')!)).toMatchObject({
        pins: expect.arrayContaining(['two']), attentionMarks: expect.arrayContaining(['two']),
      });
      expect(await call('set_project_icon', { id: 'folder:alpha', icon: 'castle' })).toMatchObject({ changed: true });
      expect(snapshot.layout.zones[0]?.icon).toBe('castle');
      expect(await call('chat_flags', { id: 'two' })).toMatchObject(flags);
      await call('set_chat_flags', { id: 'two', pinned: false, attention: false });
      expect(await call('chat_flags', { id: 'two' })).toMatchObject({ pinned: false, attention: false });
      expect(clipboard).not.toHaveBeenCalled();
      expect([openChat, closeChat, preview].map(f => f.mock.calls.length)).toEqual(before);
      expect(card('First chat').classList.contains('is-selected')).toBe(true);
      expect(document.activeElement).toBe(field);
      expect([field.value, field.selectionStart, field.selectionEnd]).toEqual(['Unsaved draft', 2, 8]);
      expect(q('.board')!.style.transform).toBe(camera);
    } finally {
      if (original) Object.defineProperty(navigator, 'clipboard', original);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
  } finally { socket.destroy(); server.release(); delete window.canvasAgui; }
});

describe('responsive conversation handoff', () => {
  function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(done => { resolve = done; });
    return { promise, resolve };
  }
  async function submit(text: string) {
    await click(q('.rail-new'));
    await click(q('[data-agent="claude"]'));
    const field = q<HTMLTextAreaElement>('dialog .cp-field')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const start = q<HTMLButtonElement>('dialog .ns-start')!;
    expect(start.disabled).toBe(false);
    await act(async () => { start.click(); start.click(); });
    expect(q('dialog.ns[open]')).toBeNull();
    expect(q('.chat-screen')?.textContent).toContain(text);
  }

  it('keeps one element through early discovery, slow confirmation and a stale push', async () => {
    const pending = deferred<string>();
    newSession.mockClear().mockReturnValueOnce(pending.promise);
    await render();
    await submit('Review lights');
    const el = card('Review lights');
    expect(el.textContent).toContain('Starting');
    expect(el.textContent).not.toContain('Working');
    expect(openChat).not.toHaveBeenCalled();
    expect(newSession).toHaveBeenCalledTimes(1);
    const key = newSession.mock.calls[0]![2]!;
    expect(el.dataset.cardId).toBe(key);
    const real = session({ id: 'acp:real', name: 'Review lights', provider: 'acp', folder: 'alpha', cwd: '/work/alpha', state: 'working' });
    await act(async () => publishSnapshot({ ...SNAPSHOT, sequence: 3, launching: { [key]: real.id }, sessions: [...SNAPSHOT.sessions, real] }));
    expect(q('[data-card-id="acp:real"]')).toBeNull();
    await act(async () => pending.resolve(real.id));
    expect(q('[data-card-id="acp:real"]')).toBe(el);
    await act(async () => publishSnapshot({ ...SNAPSHOT, sequence: 2 }));
    expect(q('[data-card-id="acp:real"]')).toBe(el);
    expect(openChat.mock.calls).toEqual([[real.id]]);
    expect(window.location.hash).toBe('#acp%3Areal');
  });

  it('retains the card as the confirmed id first appears in a delayed snapshot', async () => {
    const pending = deferred<string>();
    newSession.mockClear().mockReturnValueOnce(pending.promise);
    await render();
    await submit('Wait for discovery');
    await act(async () => pending.resolve('late'));
    const el = card('Wait for discovery');
    expect(el.dataset.cardId).toBe('late');
    const real = session({ id: 'late', name: 'Live chat', folder: 'alpha', cwd: '/work/alpha', state: 'working' });
    for (const sequence of [2, 3, 4]) {
      await act(async () => publishSnapshot({ ...SNAPSHOT, sequence, sessions: [real, ...SNAPSHOT.sessions] }));
      expect(q('[data-card-id="late"]')).toBe(el);
    }
    expect(el.textContent).toContain('Live chat');
  });

  it('resolves identical prompts in reverse order without stealing another chat', async () => {
    const a = deferred<string>(), b = deferred<string>();
    newSession.mockClear().mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise);
    await render();
    await submit('Check the scene');
    await submit('Check the scene');
    const [first, second] = newSession.mock.calls.map(call => q(`[data-card-id="${call[2]}"]`));
    expect(first).not.toBe(second);
    await act(async () => b.resolve('codex:b'));
    expect(q('[data-card-id="codex:b"]')).toBe(second);
    await click(card('First chat'));
    await act(async () => a.resolve('a'));
    expect(q('[data-card-id="a"]')).toBe(first);
    expect(window.location.hash).toBe('#one');
    expect(openChat.mock.calls).toEqual([['codex:b'], ['one']]);
  });

  it('restores the failed draft and retries only on a second explicit submission', async () => {
    newSession.mockClear().mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce('new-chat');
    await render();
    await submit('Preserve my work');
    expect(q('.chat-screen [role=alert]')?.textContent).toContain('Offline');
    await click(q('.chat-screen [role=alert] button'));
    expect(q<HTMLTextAreaElement>('dialog .cp-field')?.value).toBe('Preserve my work');
    expect(newSession).toHaveBeenCalledTimes(1);
    await click(q('dialog .ns-start'));
    expect(newSession).toHaveBeenCalledTimes(2);
    expect(newSession.mock.calls[1]![0]).toEqual(newSession.mock.calls[0]![0]);
    expect(newSession.mock.calls[1]![2]).not.toBe(newSession.mock.calls[0]![2]);
    expect(openChat.mock.calls).toEqual([['new-chat']]);
  });

  it('requires an explicit delivery check after an ambiguous provider failure', async () => {
    newSession.mockClear().mockRejectedValueOnce(new Error("Error invoking remote method 'canvas:newSession': Error: Delivery unconfirmed. Lost connection"));
    await render();
    await submit('Check before retry');
    await click(q('.chat-screen [role=alert] button'));
    const start = q<HTMLButtonElement>('dialog .ns-start')!;
    expect(start.disabled).toBe(true);
    await click(start);
    expect(newSession).toHaveBeenCalledTimes(1);
    await click(q('dialog .cp-error input'));
    expect(start.disabled).toBe(false);
    expect(newSession).toHaveBeenCalledTimes(1);
  });

  it('shows the latest selection immediately, ignores stale reads and pages recent rows locally', async () => {
    const slow = deferred<ChatState>();
    const items = Array.from({ length: 140 }, (_, i) => ({ kind: 'user' as const, id: 'u' + i, at: i, text: 'Message ' + i, images: [] }));
    openChat.mockReturnValueOnce(slow.promise).mockResolvedValueOnce({ ...chatState('two'), items });
    await render();
    await click(card('First chat'));
    expect(q('.chat-screen h1')?.textContent).toBe('First chat');
    expect(q('.desk-note')?.textContent).toContain('Opening');
    await click(card('Second chat'));
    const newest = q('[data-message-id="u139"]');
    expect(newest).toBeTruthy();
    expect(q('[data-message-id="u0"]')).toBeNull();
    await type('Keep draft');
    await act(async () => slow.resolve(chatState('one')));
    expect(q('.chat-screen h1')?.textContent).toBe('Second chat');
    expect(q('.thread')?.textContent).not.toContain('Hello from one');
    for (let i = 0; i < 5 && q('.t-older'); i++) await click(q('.t-older'));
    expect(q('[data-message-id="u139"]')).toBe(newest);
    expect(q('[data-message-id="u0"]')).toBeTruthy();
    expect(q<HTMLTextAreaElement>('.cp-field')?.value).toBe('Keep draft');
  });
});
