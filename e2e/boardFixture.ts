import type { AccountNotice, AccountReadRequest, AccountsView } from '../shared/account.ts';
import type { WorkflowRequest, WorkflowState } from '../shared/workflows.ts';
import type { AppSettings } from '../shared/bridge.ts';
import type { Page } from '@playwright/test';
import path from 'node:path';
import type { demoSnapshot } from '../server/demo.ts';
import { applyLayoutOp } from '../server/layoutOps.ts';
import type { Layout, LayoutOp } from '../shared/types.ts';

/** Opt in to a diagram through the same widget binding an owner can keep on a note. */
export function pinWorkflowMap(s: ReturnType<typeof demoSnapshot>, id: string, width = 440) {
  const zone = s.layout.zones[0]!;
  const notes = s.layout.notes ??= [];
  notes.push({ id: 'bound-map-' + notes.length, title: 'Pinned diagram', text: '', hueIndex: 0, editedAt: s.generatedAt,
    width, height: 460, place: { zone: zone.id, col: 0, top: notes.length * 480 },
    widget: { blocks: [{ type: 'workflow_map', id }] } });
}

export async function loadFixture(page: Page, snapshot: ReturnType<typeof demoSnapshot>, persist = false, workflowState?: WorkflowState, settings?: Partial<AppSettings>) {
  if (persist) await page.exposeFunction('fixtureLayoutOp', (op: LayoutOp) => {
    snapshot.layout = applyLayoutOp(snapshot.layout, op);
    return snapshot.layout;
  });
  await page.addInitScript(({ s, persist, workflowState, settings }) => {
    let publish: ((value: typeof s) => void) | undefined;
    const saved = persist && localStorage.getItem('fixture-layout');
    if (saved) s.layout = JSON.parse(saved);
    Object.defineProperty(window, 'canvas', { value: {
      ...(settings && {
        getSettings: async () => (window as unknown as { fixtureGetSettings?(): Promise<unknown> }).fixtureGetSettings?.() ?? settings,
        setSettings: async (patch: unknown) => { await (window as unknown as { fixtureSetSettings?(p: unknown): Promise<void> }).fixtureSetSettings?.(patch); },
        options: async () => ({ models: [], modes: [], mode: '', model: null, effort: null }),
        newSession: (...args: unknown[]) => (window as unknown as { fixtureStart(...args: unknown[]): Promise<string> }).fixtureStart(...args),
      }),
      ...(workflowState && {
        onWorkflows: (cb: (value: WorkflowState) => void) => {
          const update = (e: Event) => cb((e as CustomEvent<WorkflowState>).detail);
          window.addEventListener('fixture-workflows', update);
          queueMicrotask(() => cb(JSON.parse(sessionStorage.getItem('fixture-workflows') || 'null') ?? workflowState));
          return () => window.removeEventListener('fixture-workflows', update);
        },
        workflows: (req: WorkflowRequest) => (window as unknown as { fixtureWorkflowAction(req: WorkflowRequest): Promise<void> }).fixtureWorkflowAction(req),
        openChat: async (id: string) => {
          const card = s.sessions.find(c => c.id === id)!;
          return { sessionId: id, title: card.name, provider: card.provider, cwd: card.cwd, owner: card.owner,
            items: [], hasOlder: false, turn: 'idle', model: null, models: [], mode: '', modes: [] };
        },
        closeChat: () => {}, onChat: () => () => {},
      }),
      onSnapshot: (cb: (value: typeof s) => void) => {
        publish = cb;
        const update = () => {
          const next = structuredClone(s);
          next.generatedAt++;
          next.sessions[0]!.name = 'Updated during travel';
          cb(next);
        };
        const replace = (e: Event) => { s = (e as CustomEvent<typeof s>).detail; cb(s); };
        window.addEventListener('fixture-snapshot', replace);
        window.addEventListener('fixture-update', update);
        queueMicrotask(() => cb(s));
        return () => { window.removeEventListener('fixture-update', update); window.removeEventListener('fixture-snapshot', replace); };
      },
      layoutOp: async (op: LayoutOp) => {
        if (!persist) return;
        s.layout = await (window as unknown as { fixtureLayoutOp(op: LayoutOp): Promise<Layout> }).fixtureLayoutOp(op);
        localStorage.setItem('fixture-layout', JSON.stringify(s.layout));
        publish?.({ ...s, generatedAt: ++s.generatedAt });
      }, onOpenSession: () => () => {}, projectChat: async () => null, existingFolders: async (paths: string[]) => paths,
      signOutClaude: (profile: string, identity: string) =>
        (window as unknown as { fixtureSignOutClaude(p: string, k: string): Promise<void> }).fixtureSignOutClaude(profile, identity),
      signOutCodex: (profile: string, identity: string) =>
        (window as unknown as { fixtureSignOutCodex(p: string, k: string): Promise<void> }).fixtureSignOutCodex(profile, identity),
      connectSubscription: (provider: string, name?: string) =>
        (window as unknown as { fixtureConnect(p: string, n?: string): Promise<{ command: string; opened: boolean }> }).fixtureConnect(provider, name),
      accounts: async (request?: AccountReadRequest) => {
        const read = (window as unknown as { fixtureAccounts?: (request?: AccountReadRequest) => Promise<AccountsView> }).fixtureAccounts;
        if (read) return read(request);
        throw new Error('Offline fixture');
      }, onAccountsChanged: (cb: (notice?: AccountNotice) => void) => {
        const receive = (e: Event) => cb((e as CustomEvent<AccountNotice>).detail);
        window.addEventListener('fixture-accounts-changed', receive);
        return () => window.removeEventListener('fixture-accounts-changed', receive);
      },
      onAppUpdate: (cb: (state: import('../shared/appUpdate.ts').AppUpdateState) => void) => {
        const change = (e: Event) => cb((e as CustomEvent).detail);
        window.addEventListener('fixture-app-update', change);
        return () => window.removeEventListener('fixture-app-update', change);
      },
      permissions: async () => ({ notifications: 'on' }), onPreview: () => () => {}, onPreviewZoom: () => () => {},
    } });
  }, { s: snapshot, persist, workflowState, settings });
  await serveBoard(page);
}

export async function serveBoard(page: Page) {
  await page.route('http://board.test/**', route => {
    const file = new URL(route.request().url()).pathname.slice(1) || 'index.html';
    return route.fulfill({ path: path.join('web/dist', file) });
  });
}
