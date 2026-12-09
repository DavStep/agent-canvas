// @vitest-environment jsdom
// The whole page in the DOM: the canvas orb opens the canvas agent in the chat panel. Before a
// conversation it shows the empty state, whose first message starts the agent's session and
// moves the panel to that chat; "New conversation" returns to the empty state.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CanvasBridge } from '../../shared/bridge.ts';
import type { ChatState } from '../../shared/chat.ts';
import type { Snapshot } from '../../shared/types.ts';
import { session } from './testSession.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BASE: Snapshot = {
  generatedAt: 1, demo: true,
  sessions: [session({ id: 'one', stateSince: Date.now(), name: 'First chat', folder: 'alpha', cwd: '/work/alpha' })],
  layout: { version: 1, zones: [{ id: 'folder:alpha', name: 'alpha', kind: 'folder', folder: 'alpha', x: 0, y: 0, hueIndex: 0 }], assignments: {} },
  banners: { claude: null, codex: null },
};

const chatState = (id: string): ChatState => ({
  sessionId: id, provider: 'claude', owner: 'here', title: 'Some generated title', cwd: '/Users/me',
  items: [{ kind: 'user', id: `${id}-u1`, text: `Hello from ${id}`, images: [], at: 0 }],
  hasOlder: false, turn: 'idle',
  model: 'm', models: [{ id: 'm', label: 'Model M', isDefault: true }], mode: 'default', modes: [{ id: 'default', label: 'Ask' }],
  banner: null,
});

type Info = Awaited<ReturnType<CanvasBridge['agentInfo']>>;
const READY: Info = { connection: 'claude-login', available: true, reason: null };
let info: Info = READY;
let pushSnapshot: (s: Snapshot) => void = () => {};
let first: Snapshot = BASE;
const projectChat = vi.fn<CanvasBridge['projectChat']>();
const projectTask = vi.fn<CanvasBridge['projectTask']>();
let openChat: ReturnType<typeof vi.fn<CanvasBridge['openChat']>>;
let startAgent: ReturnType<typeof vi.fn<CanvasBridge['startAgent']>>;
let send: ReturnType<typeof vi.fn<CanvasBridge['send']>>;
let App: typeof import('./App.tsx').App;

beforeAll(async () => {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  Element.prototype.scrollIntoView ??= () => {};
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) { this.setAttribute('open', ''); };
  openChat = vi.fn<CanvasBridge['openChat']>(async (id) => chatState(id));
  startAgent = vi.fn<CanvasBridge['startAgent']>(async () => 'agent-1');
  send = vi.fn<CanvasBridge['send']>(async () => {});
  // The page reads window.canvas when bridge.ts loads, so the stand-in comes first.
  (window as { canvas?: Partial<CanvasBridge> }).canvas = {
    onSnapshot: (cb) => { pushSnapshot = cb; queueMicrotask(() => cb(first)); return () => {}; },
    layoutOp: async () => {}, markSeen: async () => {},
    openChat, closeChat: () => {}, onChat: () => () => {}, send,
    permissions: async () => ({ notifications: 'on' }),
    accounts: () => Promise.reject(new Error('not signed in')),
    onAccountsChanged: () => () => {},
    onOpenSession: () => () => {},
    preview: async () => ({ url: null, canGoBack: false, loading: false, error: null }), onPreview: () => () => {}, onPreviewZoom: () => () => {}, canOpenInEditor: async () => false,
    agentInfo: async () => info, projectChat, projectTask,
    startAgent,
  };
  ({ App } = await import('./App.tsx'));
});

let root: Root | null = null;
beforeEach(() => {
  window.history.replaceState(null, '', '/');
  info = READY;
  first = BASE;
  openChat.mockClear();
  projectChat.mockReset().mockResolvedValue(null);
  projectTask.mockReset().mockResolvedValue('coordinator');
  startAgent.mockClear();
  send.mockClear();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

async function render() {
  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => { root!.render(createElement(App)); });
}

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const orb = () => q<HTMLButtonElement>('[data-testid="agent-orb"]')!;
const click = async (el: HTMLElement | null) => { await act(async () => { el!.click(); }); };
const press = async (init: KeyboardEventInit, target: EventTarget = document.body) => {
  await act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })); });
};
const field = () => q<HTMLTextAreaElement>('.cp-field')!;
async function type(text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), text);
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const chips = () => [...document.querySelectorAll<HTMLButtonElement>('.agent-chip')];

describe('the pinned project chat', () => {
  it('shows priority and recent sections on an existing zone at startup', async () => {
    first = { ...BASE, sessions: [...BASE.sessions, session({ ...BASE.sessions[0]!, id: 'question', state: 'needs_you', need: 'question' })],
      layout: { ...BASE.layout, slots: { 'folder:alpha': { columns: [['one', 'question']], earlier: [] } } } };
    await render();
    expect([...document.querySelectorAll('.zone-band-title h3')].map(el => el.textContent)).toEqual(['Recent conversations']);
    expect(q('.zone-label[data-section="Priority"]')).not.toBeNull();
    const top = (id: string) => parseFloat(q<HTMLElement>(`[data-card-id="${id}"]`)!.style.top);
    expect(top('question')).toBeLessThan(top('one'));
    await act(async () => pushSnapshot({ ...first, sessions: first.sessions.map(s => ({ ...s, state: 'idle', need: null })) }));
    expect(q('[data-section="Priority"]')).toBeNull();
  });

  it('opens in the dock, accepts the first message, and continues in the provider chat', async () => {
    await render();
    await click(q('button[aria-label^="Project orchestrator in"]'));
    expect(q('dialog')).toBeNull();
    expect(q('.chat-screen.is-panel .cs-heading h1')?.textContent).toBe('alpha orchestrator');
    expect(q('.project-chat-card[aria-current="true"]')).not.toBeNull();
    expect(projectTask).not.toHaveBeenCalled();
    await type('Find the chat that worked on the parser');
    const depth = window.history.state.depth;
    await click(q('button[aria-label="Send"]'));
    expect(projectTask).toHaveBeenCalledWith('/work/alpha', 'Find the chat that worked on the parser', [], undefined);
    expect(window.location.hash).toBe('#coordinator');
    expect(window.history.state.depth).toBe(depth);
    expect(q('.thread')?.textContent).toContain('Hello from coordinator');
    // Named for its project on one row; Switch sits with the header buttons, the worker choice in the composer.
    await act(async () => pushSnapshot({ ...first, projectChats: { '/work/alpha': 'coordinator' },
      projectConversations: [{ id: 'coordinator', folder: '/work/alpha', connection: 'claude-login' }] }));
    expect(q('.chat-screen.is-panel .cs-heading h1')?.textContent).toBe('alpha orchestrator');
    expect(q('.chat-screen.is-panel .panel-location')).toBeNull();
    expect(q('.chat-screen.is-panel .cs-window button[aria-label="Switch orchestrator"]')).not.toBeNull();
    expect(q('.chat-screen.is-panel .cp-bar button[aria-label="Worker: Auto"]')).not.toBeNull();
    await type('Continue there');
    await click(q('button[aria-label="Send"]'));
    expect(send).toHaveBeenCalledWith('coordinator', 'Continue there', []);
  });

  it('resumes an existing chat found through a checkout without sending a message', async () => {
    projectChat.mockResolvedValue('existing');
    await render();
    await click(q('button[aria-label^="Project orchestrator in"]'));
    expect(openChat).toHaveBeenCalledWith('existing');
    expect(projectTask).not.toHaveBeenCalled();
  });

  it('does not pull the owner back after they leave a pending handoff', async () => {
    let finish!: (id: string) => void;
    projectTask.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    await render();
    await click(q('button[aria-label^="Project orchestrator in"]'));
    await type('Review the tests');
    await click(q('button[aria-label="Send"]'));
    await click(q('[data-card-id="one"]'));
    await act(async () => finish('later'));
    expect(window.location.hash).toBe('#one');
    expect(openChat).not.toHaveBeenCalledWith('later');
  });
});

describe('the canvas agent', () => {
  it('the orb is a button on the canvas that names the agent and its state', async () => {
    await render();
    expect(orb().closest('.workspace')).not.toBeNull();
    expect(orb().title).toBe('Canvas agent (⌘J)');
    expect(orb().getAttribute('aria-label')).toBe('Canvas agent');
    expect(orb().getAttribute('aria-expanded')).toBe('false');
    expect(orb().dataset.state).toBe('idle');
    await act(async () => { pushSnapshot({ ...BASE, generatedAt: 2, agent: session({ id: 'agent-1', state: 'needs_you', need: 'permission' }) }); });
    expect(orb().getAttribute('aria-label')).toBe('Canvas agent, needs you');
    expect(orb().dataset.state).toBe('needs');
    expect(orb().querySelector('.agent-badge')).not.toBeNull();
    // The agent is never a card, and the counts are the cards' own.
    expect(q('[data-card-id="agent-1"]')).toBeNull();
    expect(q('.counts')?.textContent).toContain('1 session');
    expect(q('.counts')?.textContent).not.toContain('need');
  });

  it('toggles the selected request independently of the corner and the other requests', async ({ onTestFinished }) => {
    const task = { id: 'request-7', thread: 'earlier', label: 'Original request', at: 0, messageId: 'earlier-u1', status: 'waiting' as const };
    first = { ...BASE, agent: session({ id: 'latest' }), agentRequests: [task, { ...task, id: 'another' }] };
    const reveal = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
    onTestFinished(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
    await render();
    const moon = q<HTMLButtonElement>('.request-moon')!;
    await click(moon);
    expect(openChat).toHaveBeenCalledWith('earlier');
    expect(reveal.mock.instances).toContain(q('[data-message-id="earlier-u1"]'));
    const expanded = () => [...document.querySelectorAll('.agent-btn, .request-moon')].map(el => el.getAttribute('aria-expanded'));
    expect(expanded()).toEqual(['false', 'true', 'false']);
    await click(q('.request-moon[data-slot="1"]'));
    expect(expanded()).toEqual(['false', 'false', 'true']);
    await click(orb());
    expect(openChat).toHaveBeenCalledWith('latest');
    expect(expanded()).toEqual(['true', 'false', 'false']);
    await click(moon);
    expect(expanded()).toEqual(['false', 'true', 'false']);
    await click(moon);
    expect(expanded()).toEqual(['false', 'false', 'false']);
    expect(document.activeElement).toBe(moon);
    expect(q('.chat-screen')).toBeNull();
  });

  it('opens on the empty state in the chat panel: a line, examples that fill the field, no card selected', async () => {
    await render();
    await click(orb());
    const panel = q('.chat-screen')!;
    expect(panel.classList.contains('is-panel')).toBe(true);
    expect(panel.getAttribute('role')).toBe('complementary');
    // One quiet row: "New thread ⌄" until the first message names it; the connection sits in its menu.
    expect(panel.querySelector('.cs-heading h1')?.textContent).toBe('New thread');
    expect(panel.querySelector('.cs-heading .agent-orb')).toBeNull();
    expect(panel.querySelector('.cs-menu .cs-meta')?.textContent).toBe('Claude subscription');
    expect(['New thread', 'Widen the panel', 'Minimise', 'Close chat'].every((name) => q(`.cs-window button[aria-label="${name}"]`))).toBe(true);
    expect(q('[data-testid="agent-start"] .agent-lead')?.textContent).toMatch(/whole canvas/);
    expect(chips().length).toBeGreaterThanOrEqual(3);
    // A project session's things are not here: no full screen, no resume command, no pickers.
    expect(q('button[aria-label="Full screen"]')).toBeNull();
    expect(panel.textContent).not.toContain('Copy resume command');
    expect(panel.querySelector('.picker')).toBeNull();
    expect(q('.card.is-selected')).toBeNull();
    expect(q('.app')?.classList.contains('has-panel')).toBe(true);
    expect(orb().getAttribute('aria-expanded')).toBe('true');
    expect(window.location.hash).toBe('#%40agent');
    expect(field().getAttribute('aria-label')).toBe('Message the canvas agent');
    expect(document.activeElement).toBe(field());
    // A chip fills the field and sends nothing.
    await click(chips()[0]!);
    expect(field().value).toBe('What needs me right now?');
    expect(startAgent).not.toHaveBeenCalled();
    expect(openChat).not.toHaveBeenCalled();
  });

  it('the first message starts the agent and the panel moves to its chat; later ones are ordinary sends', async () => {
    await render();
    await click(orb());
    await type('Give me a report by zone');
    await click(q('button[aria-label="Send"]'));
    expect(startAgent).toHaveBeenCalledWith('Give me a report by zone', [], undefined);
    expect(q('[data-testid="agent-start"]')).toBeNull();
    expect(openChat).toHaveBeenCalledWith('agent-1');
    const panel = q('.chat-screen')!;
    expect(panel.querySelector('.thread')?.textContent).toContain('Hello from agent-1');
    // Titled by the thread (its first message names it); no folder, provider or owner word.
    expect(panel.querySelector('.cs-heading h1')?.textContent).toBe('Some generated title');
    expect(panel.querySelector('.cs-menu .cs-meta')?.textContent).toBe('Claude subscription');
    expect(q('button[aria-label="Full screen"]')).toBeNull();
    expect(panel.textContent).not.toContain('Copy resume command');
    await type('and then?');
    await click(q('button[aria-label="Send"]'));
    expect(send).toHaveBeenCalledWith('agent-1', 'and then?', []);
    expect(startAgent).toHaveBeenCalledTimes(1);
  });

  it('+ opens a new thread, whose send starts another; the thread menu goes back to an earlier one', async () => {
    first = { ...BASE, agent: session({ id: 'agent-0', state: 'idle' }), agentThreads: [{ id: 'agent-0', name: 'Can you show me the bills in draft', startedAt: 1, lastAt: 2 }] };
    await render();
    await click(orb());
    expect(openChat).toHaveBeenCalledWith('agent-0');
    await click(q('[data-testid="agent-new"]'));
    expect(q('[data-testid="agent-start"]')).not.toBeNull();
    expect(q('.cs-heading h1')?.textContent).toBe('New thread');
    const earlier = q<HTMLButtonElement>('[data-testid="agent-threads"] [data-testid="agent-thread"]')!;
    expect(earlier.textContent).toContain('Show bills in draft');
    await click(earlier);
    expect(q('.thread')?.textContent).toContain('Hello from agent-0');
    await click(q('[data-testid="agent-new"]'));
    await type('start over');
    await click(q('button[aria-label="Send"]'));
    expect(startAgent).toHaveBeenCalledWith('start over', [], undefined);
    expect(q('.thread')?.textContent).toContain('Hello from agent-1');
  });

  it('says why when the agent cannot run, and sending is off', async () => {
    info = { connection: 'claude-login', available: false, reason: 'Claude Code is signed out on this Mac. Run claude, then /login.' };
    await render();
    await click(orb());
    expect(q('[data-testid="agent-unavailable"] span')?.textContent).toBe(info.reason);
    // The notice is where a login is offered, not the header.
    expect(q('[data-testid="agent-unavailable"] button')?.textContent).toBe('Log in');
    expect(q('[data-testid="agent-unavailable"]')?.getAttribute('role')).toBe('alert');
    expect(field().disabled).toBe(true);
    expect(q<HTMLButtonElement>('button[aria-label="Send"]')?.disabled).toBe(true);
    expect(chips().every((c) => c.disabled)).toBe(true);
    expect(q('.chat-screen .cs-meta')?.textContent).toBe('Claude subscription');
  });

  it('⌘J opens and closes it, Esc closes it, and focus returns to the orb', async () => {
    await render();
    await press({ key: 'j', metaKey: true });
    expect(q('[data-testid="agent-start"]')).not.toBeNull();
    // From the message field too.
    await press({ key: 'j', metaKey: true }, field());
    expect(q('.chat-screen')).toBeNull();
    expect(window.location.hash).toBe('');
    expect(document.activeElement).toBe(orb());
    await click(orb());
    await press({ key: 'Escape' }, q('.chat-screen')!);
    expect(q('.chat-screen')).toBeNull();
    await click(orb());
    await click(q('button[aria-label="Close chat"]'));
    expect(q('.chat-screen')).toBeNull();
  });

  it('a card click moves the panel from the agent to that card’s chat', async () => {
    await render();
    await click(orb());
    await click(q('[data-card-id="one"]'));
    expect(q('.chat-screen .cs-heading h1')?.textContent).toBe('Some generated title');
    expect(q('button[aria-label="Full screen"]')).not.toBeNull();
    expect(orb().getAttribute('aria-expanded')).toBe('false');
  });
});
