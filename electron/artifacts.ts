// The main-process side of a session's artifacts (shared/artifacts.ts, server/artifacts): it
// feeds the store from the open chats and the snapshot, answers the page (`window.canvasArtifacts`),
// serves the kept screenshots and recordings (canvas-media://artifact/, thumbnails cached on disk),
// and turns a comment into a message for its session through the chats' own send path.
import { clipboard, ClipboardItem, ipcMain, nativeImage, shell, type BrowserWindow, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ChatState } from '../shared/chat.ts';
import { artifactImageSize } from './artifactImageSize.ts';
import { artifactThumbnails } from './artifactThumbnail.ts';
import { showMediaMenu } from './mediaMenu.ts';
import { mediaTypes } from '../shared/chatMedia.ts';
import { ARTIFACT_CHANNELS, artifactMediaUrl, type MediaMenuPoint, isCommentId, steeringMessage, type ReviewSelection, type CommentRequest, type CommentResult, type CommentThread, type SessionArtifacts } from '../shared/artifacts.ts';
import type { RunView } from '../shared/runs.ts';
import type { SessionView } from '../shared/types.ts';
import type { ChatControlDeps } from '../server/agent/chatControl.ts';
import { deliverComment, parseAnchor, parseCommentText } from '../server/artifacts/comments.ts';
import { writeDemoArtifacts, writeDemoStrips } from '../server/artifacts/demo.ts';
import { ArtifactStore } from '../server/artifacts/store.ts';

/** What this needs of the open chats (electron/chats.ts). */
export interface ArtifactChats {
  open(cardId: string): Promise<ChatState>;
  close(cardId: string): void;
  state(cardId: string): ChatState | null;
}

export interface ArtifactsMainOptions {
  window(): BrowserWindow | null;
  trusted(e: IpcMainInvokeEvent | IpcMainEvent): boolean;
  /** <data home>/artifacts (the demo's is in its throwaway profile). */
  root: string;
  demo: boolean;
  /** The sessions on the canvas now, and the run queue's views (for queued comments). */
  sessions(): readonly SessionView[];
  runs(): readonly RunView[];
  /** The chats' send path (main's ChatControlDeps), once the app has started. */
  control(): ChatControlDeps | undefined;
  fetchFile(url: string, init: RequestInit): Promise<Response>;
}


/** A chat that keeps changing is read again at most this often; a turn that ends is read at once. */
const CAPTURE_MS = 1500;
/** After a comment is queued, the queue is read once more this much later. */
const QUEUE_RECHECK_MS = 4000;
/** Between sessions read in the background (a turn that finished with its chat closed). */
const BACKGROUND_GAP_MS = 400;

const isId = (v: unknown): v is string => typeof v === 'string' && v !== '' && v.length <= 512;

/** A stand-in screenshot for the demo: a dark board with a few cards, so a region can be marked on something. */
function demoShot(width: number, height: number, accent: [number, number, number]): Buffer {
  const px = Buffer.alloc(width * height * 4);
  const fill = (x0: number, y0: number, w: number, h: number, [r, g, b]: [number, number, number]) => {
    for (let y = Math.max(0, y0); y < Math.min(height, y0 + h); y++) {
      for (let x = Math.max(0, x0); x < Math.min(width, x0 + w); x++) {
        const i = (y * width + x) * 4;
        px[i] = b; px[i + 1] = g; px[i + 2] = r; px[i + 3] = 255; // BGRA
      }
    }
  };
  fill(0, 0, width, height, [18, 18, 20]);
  fill(0, 0, width, 44, [28, 28, 32]);
  for (let n = 0; n < 6; n++) {
    const x = 40 + (n % 3) * 250;
    const y = 80 + Math.floor(n / 3) * 170;
    fill(x, y, 220, 140, [34, 34, 40]);
    fill(x + 14, y + 16, 120, 10, [200, 200, 210]);
    fill(x + 14, y + 40, 180, 6, [90, 90, 100]);
    fill(x + 14, y + 54, 150, 6, [90, 90, 100]);
    fill(x + 14, y + 108, 54, 16, n === 1 ? accent : [60, 60, 70]);
  }
  return nativeImage.createFromBitmap(px, { width, height }).toPNG();
}

export function createArtifactsMain(opts: ArtifactsMainOptions) {
  const store = new ArtifactStore({
    root: opts.root,
    imageSize: artifactImageSize,
    log: (message) => { process.stderr.write(`agent-canvas: ${message}\n`); },
  });
  let chats: ArtifactChats | null = null;

  const push = () => {
    const w = opts.window();
    if (w && !w.isDestroyed()) w.webContents.send(ARTIFACT_CHANNELS.counts, store.counts());
  };
  store.onChange(push);

  const card = (id: string): SessionView | undefined => opts.sessions().find((s) => s.id === id);
  const metaOf = (id: string) => {
    const s = card(id);
    return s ? { cwd: s.cwd || null, name: s.name, startedAt: s.startedAt } : {};
  };

  // ── Capture ─────────────────────────────────────────────────────────────────────────────

  const lastCapture = new Map<string, number>();
  const waiting = new Map<string, NodeJS.Timeout>();
  const capture = (cardId: string): void => {
    const state = chats?.state(cardId);
    if (!state) return;
    lastCapture.set(cardId, Date.now());
    void store.ingestChat(cardId, state, metaOf(cardId)).catch(() => {});
  };
  /** An open chat changed (ChatHub's push): what it says is read again, soon. */
  const chatChanged = (cardId: string, turnEnded = false): void => {
    const pending = waiting.get(cardId);
    if (turnEnded) {
      if (pending) { clearTimeout(pending); waiting.delete(cardId); }
      capture(cardId);
      return;
    }
    if (pending) return;
    const wait = Math.max(200, CAPTURE_MS - (Date.now() - (lastCapture.get(cardId) ?? 0)));
    const timer = setTimeout(() => { waiting.delete(cardId); capture(cardId); }, wait);
    timer.unref?.();
    waiting.set(cardId, timer);
  };

  /** Reads a session's chat for its artifacts, opening it for a moment when the page has not. */
  const captureNow = async (cardId: string): Promise<void> => {
    if (!chats) return;
    const open = chats.state(cardId);
    if (open) { await store.ingestChat(cardId, open, metaOf(cardId)); return; }
    const state = await chats.open(cardId);
    try { await store.ingestChat(cardId, chats.state(cardId) ?? state, metaOf(cardId)); } finally { chats.close(cardId); }
  };

  // A turn that finished while its chat was closed is read once, in the background, one session
  // at a time. Only where reading is cheap and takes nothing: a Claude transcript on disk, or a
  // session this app runs itself.
  const lastState = new Map<string, string>();
  const backlog: string[] = [];
  let draining = false;
  const drain = async (): Promise<void> => {
    if (draining) return;
    draining = true;
    try {
      for (let id = backlog.shift(); id !== undefined; id = backlog.shift()) {
        await captureNow(id).catch(() => {});
        await new Promise((r) => setTimeout(r, BACKGROUND_GAP_MS));
      }
    } finally { draining = false; }
  };
  const sessionsChanged = (): void => {
    const sessions = opts.sessions();
    for (const s of sessions) {
      const now = `${s.state}:${s.completedAt ?? ''}`;
      const before = lastState.get(s.id);
      lastState.set(s.id, now);
      if (before === undefined || before === now) continue;
      const finished = before.startsWith('working:') && s.state !== 'working';
      if (!finished || chats?.state(s.id) || backlog.includes(s.id)) continue;
      if (s.provider === 'claude' || s.owner === 'here') backlog.push(s.id);
    }
    void drain();
    void store.syncSessions(sessions, opts.runs());
  };

  // ── Media ───────────────────────────────────────────────────────────────────────────────

  const thumbnail = artifactThumbnails();

  /** canvas-media://artifact/?session=&media=&size=thumb|full : only what the session's artifacts list. */
  async function serve(request: Request): Promise<Response> {
    const missing = () => new Response(null, { status: 404 });
    const url = new URL(request.url);
    const sessionId = url.searchParams.get('session') ?? '';
    const mediaId = url.searchParams.get('media') ?? '';
    if (!isId(sessionId) || !isId(mediaId) || !['GET', 'HEAD'].includes(request.method)) return missing();
    const found = await store.mediaFile(sessionId, mediaId).catch(() => null);
    if (!found) return missing();
    try {
      const thumb = url.searchParams.get('size') === 'thumb'
        ? await thumbnail(store.appDir(sessionId), found.file, mediaId, found.mtimeMs, found.media.kind === 'video') : null;
      const file = thumb ?? found.file;
      const mime = thumb ? 'image/jpeg' : mediaTypes[path.extname(file).slice(1).toLowerCase()];
      if (!mime || !(await fs.stat(file)).isFile()) return missing();
      const range = request.headers.get('Range');
      const res = await opts.fetchFile(pathToFileURL(file).href, { method: request.method, headers: range ? { Range: range } : {} });
      const headers = new Headers(res.headers);
      headers.set('Content-Type', mime);
      headers.set('X-Content-Type-Options', 'nosniff');
      // The address carries the file's time, so a kept thumbnail or image never goes stale.
      headers.set('Cache-Control', 'private, max-age=31536000, immutable');
      return new Response(res.body, { status: res.status, headers });
    } catch { return missing(); }
  }

  /** The marked region of a screenshot as its own image, to send with the comment; null when it cannot be cut. */
  async function cropRegion(sessionId: string, threadId: string, file: string, region: { x: number; y: number; w: number; h: number }): Promise<string | null> {
    try {
      const img = nativeImage.createFromPath(file);
      if (img.isEmpty()) return null;
      const { width, height } = img.getSize();
      const rect = {
        x: Math.round(region.x * width), y: Math.round(region.y * height),
        width: Math.max(1, Math.round(region.w * width)), height: Math.max(1, Math.round(region.h * height)),
      };
      rect.width = Math.min(rect.width, width - rect.x);
      rect.height = Math.min(rect.height, height - rect.y);
      if (rect.width < 1 || rect.height < 1) return null;
      const out = path.join(store.appDir(sessionId), 'crops', `${threadId}.png`);
      await fs.mkdir(path.dirname(out), { recursive: true, mode: 0o700 });
      await fs.writeFile(out, img.crop(rect).toPNG(), { mode: 0o600 });
      return out;
    } catch { return null; }
  }

  // ── Comments ────────────────────────────────────────────────────────────────────────────

  async function comment(value: unknown): Promise<CommentResult> {
    const v = value as Partial<CommentRequest> | null;
    if (typeof v !== 'object' || v === null || !isId(v.sessionId)) throw new TypeError('a comment names its session');
    const sessionId = v.sessionId;
    const text = parseCommentText(v.text);
    if (!card(sessionId)) throw new Error('That session is not on the canvas any more.');
    const control = opts.control();
    if (!control) throw new Error('Agent canvas is still starting.');
    if (v.draft !== undefined && (v.draft !== true || v.thread !== undefined || v.anchor?.kind !== 'diff')) {
      throw new TypeError('Only a new diff comment can be added to a review.');
    }
    const where = v.thread !== undefined
      ? (() => { if (!isCommentId(v.thread)) throw new TypeError('not a comment thread'); return { thread: v.thread }; })()
      : { anchor: parseAnchor(v.anchor), draft: v.draft };
    const { thread, message, followUp } = await store.addComment(sessionId, text, where);

    if (v.draft) return { thread, comments: await store.comments(sessionId), note: 'Added to your review.' };

    // A marked region goes along as an image; the file itself is named by its kept copy's path.
    const attachments: string[] = [];
    let media: { path: string | null; size?: { width: number; height: number } | null; cropped?: boolean } | undefined;
    if (thread.anchor.kind === 'media') {
      const found = await store.mediaFile(sessionId, thread.anchor.media).catch(() => null);
      media = { path: found?.file ?? null, size: found?.media.width && found.media.height ? { width: found.media.width, height: found.media.height } : null };
      if (found && !followUp && thread.anchor.region && found.media.kind === 'image') {
        const crop = await cropRegion(sessionId, thread.id, found.file, thread.anchor.region);
        if (crop) { attachments.push(crop); media.cropped = true; }
      }
    }
    const prompt = steeringMessage(thread, text, { followUp, media });
    // The cropped region already lives in the app's data folder: it is sent from there, not copied again.
    const deps: ChatControlDeps = { ...control, attachments: async (paths) => paths.map((p) => ({ name: path.basename(p), path: p, mime: 'image/png' })) };
    const { delivery, note } = await deliverComment(deps, sessionId, prompt, attachments);
    const updated = (await store.setDelivery(sessionId, thread.id, message.id, delivery)) ?? thread;
    // A queued comment taken back within moments of being queued is too new to call gone when the
    // queue says so (server/artifacts/comments.ts): the queue is read once more, a little later.
    if (delivery.state === 'queued') recheckQueue();
    return { thread: updated, comments: await store.comments(sessionId), note };
  }

  function recheckQueue(): void {
    setTimeout(() => { void store.syncSessions(opts.sessions(), opts.runs()); }, QUEUE_RECHECK_MS).unref?.();
  }

  const handlers: Record<Exclude<keyof typeof ARTIFACT_CHANNELS, 'counts'>, (...args: unknown[]) => unknown> = {
    get: async (id, includeFiles): Promise<SessionArtifacts> => {
      if (!isId(id)) throw new TypeError('session id must be a non-empty string');
      // The chat's own words first (it may never have been opened here), then what is on disk.
      if (card(id)) await captureNow(id).catch(() => {});
      return store.get(id, metaOf(id), includeFiles !== false);
    },
    comment,
    editReviewDraft: (id, thread, text) => {
      if (!isId(id) || !isCommentId(thread)) throw new TypeError('Invalid review draft.');
      return store.editReviewDraft(id, thread, text === null ? null : parseCommentText(text));
    },
    sendReview: async (id, value) => {
      if (!isId(id) || !Array.isArray(value)) throw new TypeError('Invalid diff review.');
      if (!card(id)) throw new Error('That session is not on the canvas any more.');
      const control = opts.control();
      if (!control) throw new Error('Agent canvas is still starting.');
      const selection: ReviewSelection[] = value.map(entry => {
        if (!entry || !isCommentId(entry.id)) throw new TypeError('Invalid review comment.');
        return { id: entry.id, text: parseCommentText(entry.text) };
      });
      const { comments, note, delivery } = await store.sendReview(id, selection, prompt => deliverComment(control, id, prompt));
      if (delivery.state === 'queued') recheckQueue();
      return { comments, note };
    },
    resolve: (id, thread, resolved): Promise<CommentThread[]> => {
      if (!isId(id) || !isCommentId(thread) || typeof resolved !== 'boolean') throw new TypeError('not a comment thread');
      return store.setResolved(id, thread, resolved);
    },
    remove: (id, thread): Promise<CommentThread[]> => {
      if (!isId(id) || !isCommentId(thread)) throw new TypeError('not a comment thread');
      return store.removeThread(id, thread);
    },
    menu: async (id, media, point, frame) => {
      const valid = (p: unknown): p is MediaMenuPoint => !!p && typeof p === 'object' && 'x' in p && 'y' in p
        && Number.isFinite(p.x) && Number.isFinite(p.y);
      const w = opts.window();
      if (!w || !isId(id) || !isId(media) || !valid(point) || (frame !== undefined && !valid(frame))) throw new Error('Invalid media selection.');
      const found = await store.mediaFile(id, media);
      if (!found) throw new Error('That file is gone.');
      const { kind, name } = found.media;
      // Recheck the indexed file at action time, including symlink substitutions.
      const original = async () => {
        const current = await store.mediaFile(id, media);
        if (!current) throw new Error('The original media file is unavailable.');
        return current.file;
      };
      const zoom = w.webContents.getZoomFactor();
      const px = (value: number) => Math.round(value * zoom);
      showMediaMenu(w, { src: artifactMediaUrl(id, found.media, 'full'), name, kind, x: px(point.x), y: px(point.y), canCopy: true }, {
        copy: async () => {
          if (kind === 'video' && frame) { w.webContents.copyVideoFrameAt(px(frame.x), px(frame.y)); return; }
          const file = await original();
          const image = nativeImage.createFromPath(kind === 'image' ? file : await thumbnail(store.appDir(id), file, media, found.mtimeMs, true));
          if (image.isEmpty()) throw new Error('The image could not be copied.');
          await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(image.toPNG())], { type: 'image/png' }) })]);
        },
        reveal: async () => { const file = await original(); if (!opts.demo) shell.showItemInFolder(file); },
        open: async () => { const file = await original(); const error = opts.demo ? '' : await shell.openPath(file); if (error) throw new Error(error); },
      });
    },
    reveal: async (id, media) => {
      if (!isId(id) || (media !== undefined && !isId(media))) throw new TypeError('session id must be a non-empty string');
      if (opts.demo) return;
      if (media !== undefined) {
        const found = await store.mediaFile(id, media);
        if (!found) throw new Error('That file is gone.');
        shell.showItemInFolder(found.file);
        return;
      }
      const dir = store.dirOf(id);
      await fs.mkdir(dir, { recursive: true, mode: 0o700 });
      const failed = await shell.openPath(dir);
      if (failed !== '') throw new Error(failed);
    },
  };

  return {
    store,
    serve,
    chatChanged,
    sessionsChanged,
    /** The open chats, once main has them. */
    attach(hub: ArtifactChats): void { chats = hub; },
    register(): void {
      ipcMain.handle(ARTIFACT_CHANNELS.counts, (e) => {
        if (!opts.trusted(e)) throw new Error('refused');
        return store.counts();
      });
      for (const [name, fn] of Object.entries(handlers) as [keyof typeof handlers, (...args: unknown[]) => unknown][]) {
        ipcMain.handle(ARTIFACT_CHANNELS[name], (e, ...args: unknown[]) => {
          if (!opts.trusted(e)) throw new Error('refused');
          return fn(...args);
        });
      }
    },
    /** Reads what earlier runs kept; the demo writes its own stand-ins first. */
    async start(): Promise<void> {
      if (opts.demo) {
        await writeDemoArtifacts(opts.root, {
          'canvas-after.png': demoShot(840, 440, [122, 92, 255]),
          'purchase-sheet.png': demoShot(640, 440, [52, 199, 120]),
          ...(process.env.AGENT_CANVAS_DEMO_ARTIFACTS === 'all'
            ? { 'playback.webm': await fs.readFile(path.join(import.meta.dirname, 'demo-recording.webm')) } : {}),
        }).catch((err: unknown) => process.stderr.write(`agent-canvas: demo artifacts not written: ${(err as Error).message}\n`));
        // Test-only: every demo card gets a strip, to measure the board with one on each card.
        if (process.env.AGENT_CANVAS_DEMO_ARTIFACTS === 'all') await writeDemoStrips(opts.root, opts.sessions().map((s) => s.id)).catch(() => {});
      }
      await store.load();
      sessionsChanged();
    },
  };
}
