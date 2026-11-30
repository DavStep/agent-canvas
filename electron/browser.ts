// The browser agent in the main process (server/browser, docs/browser.md): the desk every
// session's browser tools reach, the sockets Codex and ACP agents reach it through, and what the
// page is told (shared/browser.ts): each session's small view, and JPEG frames for the one session
// someone watches. The page can do two things: Stop a session's browser, and allow it again.
import { app, ipcMain, type BrowserWindow, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import fs from 'node:fs/promises';
import type { ApprovalAnswer } from '../shared/chat.ts';
import { BROWSER_CHANNELS, type BrowserFrame } from '../shared/browser.ts';
import type { SafetyLevel } from '../shared/safety.ts';
import { BrowserDesk } from '../server/browser/desk.ts';
import { playwrightLoader } from '../server/browser/driver.ts';
import { BrowserInstaller } from '../server/browser/install.ts';
import { BrowserMcpHub } from '../server/browser/mcp.ts';
import type { OwnerAsk, SessionToolsOffer } from '../server/browser/offer.ts';

export interface BrowserMainOptions {
  window(): BrowserWindow | null;
  trusted(e: IpcMainInvokeEvent | IpcMainEvent): boolean;
  /** Where Chromium is downloaded to: app data (the demo's is in its throwaway profile). */
  dir: string;
  /** False in the demo, which downloads nothing unless a test gave it a folder. */
  canDownload: boolean;
  artifactsDir(cardId: string): string;
  artifactsChanged(cardId: string): void;
  safety(cardId: string): SafetyLevel | null;
  taskText(cardId: string): string;
  sessionName(cardId: string): string | null;
  ask(cardId: string, ask: OwnerAsk): Promise<ApprovalAnswer>;
}

const isId = (v: unknown): v is string => typeof v === 'string' && v !== '' && v.length <= 512;

export function createBrowserMain(opts: BrowserMainOptions) {
  const installer = new BrowserInstaller({
    dir: opts.dir, canDownload: opts.canDownload,
    log: (message) => { process.stderr.write(`agent-canvas: ${message}\n`); },
  });
  const desk = new BrowserDesk({
    installer,
    playwright: playwrightLoader(opts.dir),
    host: {
      artifactsDir: opts.artifactsDir, artifactsChanged: opts.artifactsChanged, safety: opts.safety,
      taskText: opts.taskText, sessionName: opts.sessionName, ask: opts.ask,
    },
  });
  const hub = new BrowserMcpHub(desk, app.getVersion());

  const send = (channel: string, payload: unknown): void => {
    const w = opts.window();
    if (w && !w.isDestroyed()) w.webContents.send(channel, payload);
  };
  desk.onViews((views) => send(BROWSER_CHANNELS.views, views));

  /** The sessions the page watches, with how many of its views watch each. */
  const watching = new Map<string, { count: number; off: () => void }>();
  const watch = (sessionId: string): void => {
    const known = watching.get(sessionId);
    if (known) { known.count += 1; return; }
    const off = desk.watch(sessionId, (frame: BrowserFrame) => send(BROWSER_CHANNELS.frame, frame));
    watching.set(sessionId, { count: 1, off });
  };
  const unwatch = (sessionId: string): void => {
    const known = watching.get(sessionId);
    if (!known) return;
    known.count -= 1;
    if (known.count > 0) return;
    watching.delete(sessionId);
    known.off();
  };
  /** A reloaded or crashed page watches nothing any more. */
  const unwatchAll = (): void => {
    for (const w of watching.values()) w.off();
    watching.clear();
  };

  return {
    desk,
    hub,
    /** What each engine gives its work sessions. */
    offer: hub.offer() as SessionToolsOffer,
    unwatchAll,
    register(): void {
      ipcMain.handle(BROWSER_CHANNELS.views, (e) => (opts.trusted(e) ? desk.views() : {}));
      ipcMain.on(BROWSER_CHANNELS.watch, (e, id: unknown) => { if (opts.trusted(e) && isId(id)) watch(id); });
      ipcMain.on(BROWSER_CHANNELS.unwatch, (e, id: unknown) => { if (opts.trusted(e) && isId(id)) unwatch(id); });
      ipcMain.handle(BROWSER_CHANNELS.stop, async (e, id: unknown) => {
        if (!opts.trusted(e) || !isId(id)) throw new Error('refused');
        await desk.stop(id);
      });
      ipcMain.handle(BROWSER_CHANNELS.allow, (e, id: unknown) => {
        if (!opts.trusted(e) || !isId(id)) throw new Error('refused');
        desk.allow(id);
      });
    },
    /** Test-only (the demo, AGENT_CANVAS_DEMO_BROWSER): gives the named demo sessions the stdio
        server a Codex or ACP session would get, and writes its command where the e2e test finds
        it, so the test can speak MCP to the real desk. Their folder is the one the demo was
        started from (the checkout under test). */
    async offerDemo(cardIds: readonly string[], file: string): Promise<void> {
      const out: Record<string, { command: string; args: string[] }> = {};
      for (const cardId of cardIds) {
        const s = hub.stdio({ provider: 'claude', id: () => cardId, cwd: process.cwd() });
        out[cardId] = { command: s.command, args: s.args };
      }
      await fs.writeFile(file, JSON.stringify(out), { mode: 0o600 });
    },
    /** Every browser and every launched instance ends, and the sockets close. */
    async stop(): Promise<void> {
      unwatchAll();
      hub.close();
      await desk.shutdown();
    },
  };
}
