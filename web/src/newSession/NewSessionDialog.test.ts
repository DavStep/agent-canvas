// @vitest-environment jsdom
// The dialog in the DOM, under <StrictMode> as main.tsx renders it: development React mounts,
// cleans up and mounts again, and the dialog must still hear back from its start.
import { screenshot } from '../../../fixtures/screenshot.ts';
import { chooseOption, dropdownOptions } from '../components/dropdownTestUtils.ts';
import { act, createElement, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AccountsView } from '../../../shared/account.ts';
import type { CanvasBridge, ProviderOptions } from '../../../shared/bridge.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OPTIONS: ProviderOptions = {
  models: [{ id: 'default', label: 'Default', isDefault: true }], model: 'default', effort: null, modes: [{ id: 'default', label: 'Ask' }], mode: 'default',
};

const acpAgent = (id: string, name: string, command: string, extra: Record<string, unknown> = {}) =>
  ({ id, name, command, args: [], env: {}, icon: 'agent', path: `/usr/local/bin/${command}`, install: null, ...extra });
/** Settings with three ACP agents: Gemini (shown by default), the Claude adapter (hidden by
    default) and the Codex adapter the owner chose to show. */
const SETTINGS = {
  agentConnection: 'claude-login', defaults: {}, shownModels: { claude: null, codex: null }, acpPresets: [],
  acpAgents: [
    acpAgent('gemini', 'Gemini CLI', 'gemini'),
    acpAgent('claude-acp', 'Claude Code (ACP)', 'claude-agent-acp'),
    acpAgent('codex-acp', 'Codex (ACP)', 'codex-acp', { showInNewSession: true }),
  ],
};

const projectTask = vi.fn<CanvasBridge['projectTask']>();
let newSession: ReturnType<typeof vi.fn<CanvasBridge['newSession']>>;
let NewSessionDialog: typeof import('./NewSessionDialog.tsx').NewSessionDialog;

beforeAll(async () => {
  // jsdom has <dialog> but no modal API.
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) { this.setAttribute('open', ''); };
  newSession = vi.fn<CanvasBridge['newSession']>();
  // The page reads window.canvas when bridge.ts loads, so the stand-in comes first.
  (window as { canvas?: Partial<CanvasBridge> }).canvas = {
    options: async () => OPTIONS, pickFolder: async () => null, newSession, projectTask, existingFolders: async (paths) => paths,
    getSettings: async () => SETTINGS as unknown as Awaited<ReturnType<CanvasBridge['getSettings']>>,
  };
  ({ NewSessionDialog } = await import('./NewSessionDialog.tsx'));
});

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

async function render(onStarted = vi.fn(), onClose = vi.fn(), after?: { id: string; name: string }, accounts?: AccountsView) {
  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => {
    root!.render(createElement(StrictMode, null, createElement(NewSessionDialog, {
      sessions: [], layout: { version: 1, zones: [
        { kind: 'folder', id: 'folder:beta', folder: 'beta', name: 'Beta', path: '/work/beta',
          x: null, y: null, hueIndex: 0, color: '#21bacc', icon: 'gauge' },
      ], assignments: {} }, cwd: '/work/alpha', onClose, onStarted, after, accounts,
    })));
  });
  return { onStarted, onClose };
}

/** Types into the message field as a person would (React listens for input events). */
function type(text: string): void {
  const field = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="First message"]')!;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

const button = (name: string) => [...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent) === name)!;

describe('NewSessionDialog under StrictMode', () => {
  it('shows the project mark in the menu and follows the selected folder', async () => {
    await render();
    const picker = button('Project');
    const icon = (row: Element) => row.querySelector('.zone-mark')?.getAttribute('data-icon');
    expect(icon(picker)).toBe('square');
    const rows = dropdownOptions(picker);
    expect(rows.map(icon)).toEqual(['square', 'gauge', undefined]);
    await act(async () => rows[1]!.click());
    expect(icon(picker)).toBe('gauge');
    expect(picker.querySelector('span')?.style.getPropertyValue('--zone-hue')).toBe('#21bacc');
  });

  it('waits for pasted images before accepting Start or Enter', async () => {
    let finish!: () => void;
    const png = screenshot(2, 2);
    const dataUrl = 'data:image/png;base64,' + png.toString('base64');
    vi.stubGlobal('createImageBitmap', async () => ({ close() {} }));
    const read = vi.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementation(function (this: FileReader) {
      finish = () => {
        Object.defineProperty(this, 'result', { value: dataUrl });
        this.onload?.(new ProgressEvent('load') as ProgressEvent<FileReader>);
      };
    });
    try {
      newSession.mockClear().mockResolvedValue('card');
      await render();
      await act(async () => { button('Claude').click(); });
      const field = document.querySelector('textarea')!;
      const files = [Object.assign(new File([new Uint8Array(png)], 'a.png', { type: 'image/png' }), {
        slice: () => ({ arrayBuffer: async () => new Uint8Array(png).buffer }),
      })];
      await act(async () => {
        type('Look here');
        field.dispatchEvent(Object.assign(new Event('paste', { bubbles: true }), { clipboardData: { files } }));
      });
      expect(button('Start').disabled).toBe(true);
      await act(async () => {
        button('Start').click();
        field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });
      expect(newSession).not.toHaveBeenCalled();
      await act(async () => finish());
      await act(async () => { button('Start').click(); });
      expect(newSession).toHaveBeenCalledTimes(1);
      expect(newSession.mock.calls[0]![0].images).toEqual([{ mime: 'image/png', dataUrl }]);
    } finally { read.mockRestore(); vi.unstubAllGlobals(); }
  });

  it('opens on the orchestrator and sends to it', async () => {
    projectTask.mockResolvedValue('new-coordinator');
    const { onStarted } = await render();
    expect(button('Orchestrator').getAttribute('aria-checked')).toBe('true');
    await act(async () => { type('Route this task'); });
    await act(async () => { button('Send to orchestrator').click(); });
    expect(projectTask).toHaveBeenCalledWith('/work/alpha', 'Route this task', []);
    expect(onStarted).toHaveBeenCalledWith('new-coordinator');
  });

  it('a refused start shows its reason inline and the dialog stays open', async () => {
    newSession.mockRejectedValueOnce(new Error("Error invoking remote method 'canvas:newSession': Error: The folder /work/alpha no longer exists"));
    const { onStarted, onClose } = await render();
    await act(async () => { button('Claude').click(); });
    await act(async () => { type('Fix the build'); });
    expect(button('Start').disabled).toBe(false);
    await act(async () => { button('Start').click(); });
    expect(document.querySelector('[role="alert"]')?.textContent).toBe('The folder /work/alpha no longer exists');
    expect(button('Start').disabled).toBe(false);
    expect(document.querySelector('dialog[open]')).not.toBeNull();
    expect(onStarted).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a start that succeeds hands its card id on', async () => {
    newSession.mockResolvedValueOnce('card-1');
    const { onStarted } = await render();
    await act(async () => { button('Claude').click(); });
    await act(async () => { type('Fix the build'); });
    await act(async () => { button('Start').click(); });
    expect(onStarted).toHaveBeenCalledWith('card-1');
    expect(newSession).toHaveBeenLastCalledWith({ provider: 'claude', cwd: '/work/alpha', model: null, effort: null, mode: 'default', text: 'Fix the build', images: [] }, undefined);
  });

  it('queues the first message after the source and opens the linked card', async () => {
    newSession.mockResolvedValueOnce('plan:run-1');
    const { onStarted } = await render(vi.fn(), vi.fn(), { id: 'source', name: 'Fix login' });
    expect(document.querySelector('dialog')?.textContent).toContain('after “Fix login” finishes');
    // A queued session is never the orchestrator: it is not offered, and the dialog opens on Claude.
    expect(button('Orchestrator')).toBeUndefined();
    expect(button('Claude').getAttribute('aria-checked')).toBe('true');
    await act(async () => { type('Test login'); });
    await act(async () => { button('Queue session').click(); });
    expect(newSession).toHaveBeenLastCalledWith(expect.objectContaining({ cwd: '/work/alpha', text: 'Test login' }), 'source');
    expect(onStarted).toHaveBeenCalledWith('plan:run-1');
  });

  it('offers the orchestrator first, then Claude, Codex and the ACP agents shown in New session; the Claude and Codex adapters only when turned on', async () => {
    await render();
    await act(async () => { await Promise.resolve(); });
    const tabs = [...document.querySelectorAll('[aria-label="Start with"] [role="radio"]')].map((b) => b.textContent);
    expect(tabs).toEqual(['Orchestrator', 'Claude', 'Codex', 'Gemini CLI', 'Codex (ACP)']);
  });

  it('shows the native identity, suppresses signed-out routes and aliases, and starts the chosen named login', async () => {
    const named = (id: string, home: string) => acpAgent(id, 'Work Codex', 'codex-acp', { env: { CODEX_HOME: home } });
    const extra = [named('work', '/profiles/work'), named('alias', '/profiles/work'), named('other', '/profiles/other'), named('old', '/profiles/old')];
    SETTINGS.acpAgents.push(...extra);
    const login = { provider: 'codex' as const, signedIn: true, subscription: true, plan: 'pro', email: 'owner@example.com', windows: [], note: null, loginBinding: 'a'.repeat(64) };
    const accounts: AccountsView = { claude: { ...login, provider: 'claude', signedIn: false }, codex: login,
      adapterRoutes: Object.fromEntries([['work', 'one'], ['alias', 'one'], ['other', 'two'], ['old', 'three']].map(([id, profileId]) => [id, { provider: 'codex', profileId }])),
      profiles: [{ ...login, profileId: 'one', email: 'work@example.com', loginBinding: 'b'.repeat(64) }, { ...login, profileId: 'two', email: 'studio@example.com' }, { ...login, signedIn: false, profileId: 'three' }] };
    try {
      await render(vi.fn(), vi.fn(), undefined, accounts);
      expect(document.querySelector('[data-agent="codex"]')?.textContent).toContain('This Mac · owner@example.com');
      expect(document.querySelectorAll('[data-agent="claude"], [data-agent="acp:alias"], [data-agent="acp:old"]')).toHaveLength(0);
      expect(document.querySelector('[data-agent="acp:other"]')?.textContent).toContain('studio@example.com');
      await act(async () => document.querySelector<HTMLButtonElement>('[data-agent="acp:work"]')!.click());
      await act(async () => type('Run this on the work login'));
      await act(async () => button('Start').click());
      expect(newSession).toHaveBeenLastCalledWith(expect.objectContaining({ provider: 'acp', agent: 'work', loginBinding: 'b'.repeat(64) }), undefined);
    } finally { SETTINGS.acpAgents.splice(-extra.length); }
  });

  it('ignores late native and ACP reads when switching back and submits both named profile selectors', async () => {
    const { newSessionBridge } = await import('../bridge.ts');
    const model = 'gpt-6.3-astra';
    const named = { ...OPTIONS, models: [{ id: model, label: model, isDefault: false, efforts: ['high', 'persistent'], defaultEffort: 'high' }],
      model, effort: 'high', modes: [], mode: '' };
    let slowNamed!: (o: ProviderOptions) => void;
    let slowNative!: (o: ProviderOptions) => void;
    const options = vi.spyOn(newSessionBridge, 'options')
      .mockImplementationOnce(() => new Promise(resolve => { slowNamed = resolve; }))
      .mockImplementationOnce(() => new Promise(resolve => { slowNative = resolve; }))
      .mockResolvedValueOnce(named);
    try {
      await render();
      await act(async () => button('Codex (ACP)').click());
      await act(async () => button('Codex').click());
      await act(async () => button('Codex (ACP)').click());
      await act(async () => { slowNative(OPTIONS); slowNamed(OPTIONS); });
      expect(button('Model').textContent).toContain('Astra 6.3');
      expect(button('Thinking').textContent).toContain('High');
      await chooseOption(button('Thinking'), 'persistent');
      await act(async () => type('Run on named login'));
      newSession.mockResolvedValueOnce('fixture');
      await act(async () => button('Start').click());
      expect(newSession).toHaveBeenLastCalledWith(expect.objectContaining({ provider: 'acp', agent: 'codex-acp', model, effort: 'persistent', mode: null }), undefined);
    } finally { options.mockRestore(); }
  });

  it('Cancel closes while a start is pending, and its late answer opens nothing', async () => {
    let settle!: (id: string) => void;
    newSession.mockReturnValueOnce(new Promise<string>((r) => { settle = r; }));
    const { onStarted, onClose } = await render();
    await act(async () => { button('Claude').click(); });
    await act(async () => { type('Fix the build'); });
    await act(async () => { button('Start').click(); });
    expect(button('Starting…').disabled).toBe(true);
    await act(async () => { button('Cancel').click(); });
    expect(onClose).toHaveBeenCalledTimes(1);
    await act(async () => { settle('card-2'); });
    expect(onStarted).not.toHaveBeenCalled();
  });
});
