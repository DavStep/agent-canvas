import { constants, type Stats } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { ChatState } from '../shared/chat.ts';
import { canOpenChatFile, replyDeliveries, type ChatFileResult } from '../shared/chatFiles.ts';
import { splitFiles } from '../shared/attachments.ts';
import { incompleteMovie } from './videoStream.ts';
import { mediaTypes } from '../shared/chatMedia.ts';
import { CAPTURED_DIR, INBOX_DIR, sessionKey } from '../server/artifacts/store.ts';
import { validate } from './ipc.ts';

interface FileHost {
  state(id: string): ChatState | null;
  artifacts: string;
  downloads: string;
  choose(defaultPath: string): Promise<string | null>;
  reveal(file: string): void;
  open(file: string): Promise<string>;
}

async function suggestedPath(dir: string, name: string) {
  const { name: stem, ext } = path.parse(name);
  for (let n = 1; n <= 100; n++) {
    const file = path.join(dir, n === 1 ? name : `${stem} (${n})${ext}`);
    if (!await fs.lstat(file).catch(() => null)) return file;
  }
  return path.join(dir, name);
}

// Pin the regular file across the dialog. Never truncate an existing destination,
// including a hard link, a symlink or a file created while the sheet was open.
async function save(host: FileHost, file: string, source: Stats): Promise<ChatFileResult> {
  const input = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await input.stat();
    if (!stat.isFile() || stat.dev !== source.dev || stat.ino !== source.ino) return { status: 'missing' };
    const dest = await host.choose(await suggestedPath(host.downloads, path.basename(file)));
    if (!dest) return { status: 'cancelled' };
    let output;
    try { output = await fs.open(dest, 'wx', 0o600); }
    catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      const other = await fs.stat(dest).catch(() => null);
      return { status: other?.dev === stat.dev && other.ino === stat.ino ? 'same' : 'exists' };
    }
    let created: Stats | undefined;
    try {
      created = await output.stat();
      await pipeline(input.createReadStream(), output.createWriteStream());
      return { status: 'saved' };
    } catch (err) {
      const partial = await fs.lstat(dest).catch(() => null);
      if (created && partial?.dev === created.dev && partial.ino === created.ino) await fs.unlink(dest);
      throw err;
    } finally { await output.close(); }
  } finally { await input.close(); }
}

export async function chatFile(host: FileHost, session: unknown, itemId: unknown, source: unknown, action: unknown): Promise<ChatFileResult> {
  const id = validate.sessionId(session);
  const file = validate.filePath(source);
  const items = host.state(id)?.items ?? [];
  const item = items.find(i => i.id === itemId);
  // Only the exact attachment on this sent message gets video actions. A filename
  // in the prose, a different chat or a deceptive extension grants nothing.
  const mime = mediaTypes[path.extname(file).slice(1).toLowerCase()];
  const sent = item?.kind === 'user' && typeof mime === 'string' && mime.startsWith('video/')
    && splitFiles(item.text).files.some(f => f.path === file);
  if (sent) {
    if (action !== 'info' && action !== 'open' && action !== 'reveal') return { status: 'missing' };
  } else if (item?.kind !== 'assistant' || item.streaming || !replyDeliveries(items, item.id).get(item.id)?.has(file)) return { status: 'missing' };
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile()) return { status: 'missing' };
    const real = await fs.realpath(file);
    if (sent && path.extname(real).toLowerCase() !== path.extname(file).toLowerCase()) return { status: 'missing' };
    const root = await fs.realpath(host.artifacts).catch(() => host.artifacts);
    if (file.startsWith(host.artifacts + path.sep) && real !== path.join(root, path.relative(host.artifacts, file))) return { status: 'missing' };
    if (real.startsWith(root + path.sep)) {
      const [folder, ...steps] = path.relative(root, real).split(path.sep);
      if ((folder !== sessionKey(id) && folder !== INBOX_DIR) || steps.some(s => s.startsWith('.')) || steps[0] === CAPTURED_DIR) return { status: 'missing' };
    }
    switch (action) {
      case 'info': return { status: 'available', size: stat.size,
        ...(sent && await incompleteMovie(real) ? { incomplete: true } : {}) };
      case 'save': return await save(host, real, stat).catch(() => ({ status: 'error' as const }));
      case 'reveal': host.reveal(real); return { status: 'opened' };
      case 'open':
        if ((sent || canOpenChatFile(real)) && !(stat.mode & 0o111) && !await host.open(real)) return { status: 'opened' };
    }
    return { status: 'error' };
  } catch (err) {
    return { status: (err as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'error' };
  }
}
