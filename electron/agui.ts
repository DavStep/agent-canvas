// The AG-UI layer in the main process (docs/agui.md): the hub, its IPC, and the widgets kept on
// disk so a reopened chat still draws them.
import { readFileSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ipcMain, type BrowserWindow, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import { createAguiHub, type AguiHub } from '../server/agui/hub.ts';
import { AGUI_CHANNELS as C } from '../shared/agui/channels.ts';
import type { Widget } from '../shared/agui/widgets.ts';
import type { JsonPatchOperation } from '../shared/agui/events.ts';

export interface AguiMainDeps {
  window(): BrowserWindow | null;
  trusted(e: IpcMainInvokeEvent | IpcMainEvent): boolean;
  /** Where widgets are kept; null keeps them in memory (the demo). */
  file: string | null;
}

function loadWidgets(file: string | null): Record<string, Widget> {
  if (file === null) return {};
  try {
    const v = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v as Record<string, Widget>).filter(([k, w]) => /^w-[a-z0-9-]+$/.test(k) && Array.isArray(w?.blocks)));
  } catch {
    return {};
  }
}

export function createAguiMain(deps: AguiMainDeps): { hub: AguiHub; register(): void } {
  let saving: Promise<void> = Promise.resolve();
  const save = (w: Record<string, Widget>) => {
    if (deps.file === null) return;
    const file = deps.file;
    const text = JSON.stringify(w);
    saving = saving.then(async () => {
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(`${file}.tmp`, text);
      await rename(`${file}.tmp`, file);
    }).catch(() => {});
  };
  const hub = createAguiHub({
    send: (e) => {
      const w = deps.window();
      if (w === null || w.isDestroyed()) return false;
      w.webContents.send(C.event, e);
      return true;
    },
    widgets: loadWidgets(deps.file),
    saveWidgets: save,
  });
  return {
    hub,
    register(): void {
      ipcMain.handle(C.snapshot, (e) => {
        if (!deps.trusted(e)) throw new Error('refused');
        return hub.snapshot();
      });
      ipcMain.on(C.report, (e, patch: unknown) => {
        if (!deps.trusted(e) || !Array.isArray(patch) || patch.length > 200) return;
        hub.report(patch as JsonPatchOperation[]);
      });
      ipcMain.on(C.answer, (e, id: unknown, r: unknown) => {
        if (!deps.trusted(e) || typeof id !== 'string' || typeof r !== 'object' || r === null) return;
        const { text, isError } = r as { text?: unknown; isError?: unknown };
        hub.answer(id, { text: typeof text === 'string' ? text.slice(0, 4000) : '', isError: isError === true });
      });
    },
  };
}
