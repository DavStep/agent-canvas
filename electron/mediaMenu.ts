import { clipboard, dialog, Menu, type BrowserWindow, type MenuItemConstructorOptions } from 'electron';
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { mediaTypes } from '../shared/chatMedia.ts';

type Kind = 'image' | 'video';
interface MediaTarget { kind: Kind; src: string; name: string; x: number; y: number; canCopy: boolean }

function allowedSource(src: string, kind: Kind): boolean {
  return /^https:\/\//i.test(src) || /^canvas-media:\/\/(item|artifact|board|note)\//.test(src)
    || (src.startsWith(`data:${kind}/`) && /^data:[\w/+.-]+;base64,/i.test(src));
}

function filename({ src, kind, name }: MediaTarget, mime: string): string {
  let original = name;
  if (!src.startsWith('data:')) {
    const url = new URL(src);
    if (url.protocol === 'canvas-media:' && url.host === 'item') original = url.searchParams.get('src') || name;
    // Local paths can already contain literal percent escapes. Decode URL paths only.
    if (url.protocol === 'https:' || original.startsWith('file:///')) {
      original = (url.protocol === 'https:' ? url : new URL(original)).pathname;
      try { original = decodeURIComponent(original); } catch { /* keep the literal filename */ }
    }
  }
  const base = path.basename(original).replace(/[:\\\x00-\x1f]/g, '-').replace(/^\.+/, '') || kind;
  if (mediaTypes[path.extname(base).slice(1).toLowerCase()]?.startsWith(kind + '/')) return base;
  const ext = Object.keys(mediaTypes).find(key => mediaTypes[key] === mime);
  return ext ? `${base}.${ext}` : kind;
}

async function saveMedia(w: BrowserWindow, target: MediaTarget): Promise<void> {
  const response = target.src.startsWith('data:') ? await fetch(target.src)
    : await w.webContents.session.fetch(target.src, { credentials: 'omit' });
  const body = response.body;
  try {
    if (!response.ok || !body) throw new Error('The original file is unavailable.');
    const mime = response.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase() ?? '';
    if (mime && mime !== 'application/octet-stream' && !mime.startsWith(target.kind + '/')) {
      throw new Error('The source no longer contains this type of media.');
    }
    const { canceled, filePath } = await dialog.showSaveDialog(w, { defaultPath: filename(target, mime) });
    if (canceled || !filePath) return;
    const temporary = path.join(path.dirname(filePath), `.agent-canvas-${randomUUID()}.tmp`);
    try {
      await pipeline(body, createWriteStream(temporary, { flags: 'wx', mode: 0o600 }));
      await rename(temporary, filePath);
    } finally { await rm(temporary, { force: true }); }
  } finally { await body?.cancel().catch(() => {}); }
}

/** Only the isolated preload sends this event, for a user gesture on marked media. */
interface KeptFileActions {
  copy(): Promise<void>;
  reveal(): Promise<void>;
  open(): Promise<void>;
}
export function showMediaMenu(w: BrowserWindow, target: MediaTarget, file?: KeptFileActions): void {
  if (!target || (target.kind !== 'image' && target.kind !== 'video') || typeof target.src !== 'string'
    || !allowedSource(target.src, target.kind) || typeof target.name !== 'string'
    || !Number.isSafeInteger(target.x) || !Number.isSafeInteger(target.y)) return;
  const { kind, src, x, y } = target;
  const image = kind === 'image';
  const report = (err: unknown) => { void dialog.showMessageBox(w, { type: 'error', message: 'Media action failed', detail: err instanceof Error ? err.message : String(err) }); };
  const items: MenuItemConstructorOptions[] = [
    { label: image ? 'Copy Image' : 'Copy Video Frame', enabled: target.canCopy === true, click: () => {
      if (file) void file.copy().catch(report);
      else if (image) w.webContents.copyImageAt(x, y);
      else w.webContents.copyVideoFrameAt(x, y);
    } },
  ];
  if (/^https:\/\//i.test(src)) items.push({ label: 'Copy Link', click: () => { void clipboard.writeText(src).catch(report); } });
  items.push({ label: image ? 'Save Image As…' : 'Save Video As…', click: () => { void saveMedia(w, target).catch(report); } });
  if (file) items.push(
    { type: 'separator' },
    { label: 'Reveal in Finder', click: () => { void file.reveal().catch(report); } },
    { label: 'Open in Default App', click: () => { void file.open().catch(report); } },
  );
  Menu.buildFromTemplate(items).popup({ window: w, x, y });
}
