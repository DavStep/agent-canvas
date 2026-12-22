// The composer and persisted queue own the original. Only construct a wire
// copy for a route that cannot accept it. Never edit a user's file in place.
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { ImageRef } from '../../shared/chat.ts';
import { HEADER_BYTES, imageSize } from '../../shared/imageInput.ts';

const run = promisify(execFile);
// https://platform.claude.com/docs/en/build-with-claude/vision (encoded bytes).
const CLAUDE_ENCODED = 10_000_000;
const BEDROCK_ENCODED = 5_000_000;
interface Route {
  claude?: boolean;
  bedrock?: string;
  frameBudget?: number;
  keepImages?(images: ImageRef[]): Promise<unknown>;
}

async function compatibleCopy(data: string, mime: string, edge: number, maxEdge: number, budget: number): Promise<ImageRef> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'canvas-image-'));
  try {
    const input = path.join(dir, 'input.' + mime.slice(6));
    await fs.writeFile(input, Buffer.from(data, 'base64'), { mode: 0o600 });
    // Prefer a lossless re-encode for screenshots, then preserve detail at
    // full resolution before stepping down for high-entropy images.
    for (const [format, quality, side] of [['png', '', maxEdge], ['jpeg', '94', maxEdge],
      ['jpeg', '86', 4096], ['jpeg', '84', 3000], ['jpeg', '80', 2048]] as const) {
      const output = path.join(dir, 'copy.' + format);
      const limit = Math.min(side, maxEdge);
      await run('/usr/bin/sips', ['-s', 'format', format, ...(quality ? ['-s', 'formatOptions', quality] : []),
        ...(edge > limit ? ['-Z', String(limit)] : []), input, '--out', output], { timeout: 15000 });
      if (4 * Math.ceil((await fs.stat(output)).size / 3) > budget) continue;
      const bytes = await fs.readFile(output);
      const type = 'image/' + format;
      const { width, height } = imageSize(bytes, type);
      if (Math.max(width, height) <= maxEdge) return { mime: type, dataUrl: `data:${type};base64,${bytes.toString('base64')}` };
    }
  } catch {
    throw new Error('Could not prepare this image locally. Export it again as PNG or JPEG.');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
  throw new Error('Image still exceeds the provider limit. Crop it or send fewer images.');
}

export async function providerImages(images: ImageRef[], route: Route): Promise<ImageRef[]> {
  const maxEdge = route.claude ? 8000 : Infinity;
  const claudeBytes = /^(1|true)$/i.test(route.bedrock ?? '') ? BEDROCK_ENCODED : CLAUDE_ENCODED;
  const maxEncoded = route.claude ? claudeBytes : Infinity;
  const parts = images.map(({ mime, dataUrl }, index) => {
    const prefix = `data:${mime};base64,`;
    if (!dataUrl.startsWith(prefix)) throw new Error('Images must be data: URLs');
    const data = dataUrl.slice(prefix.length);
    const { width, height } = imageSize(Buffer.from(data.slice(0, HEADER_BYTES / 3 * 4), 'base64'), mime);
    return { index, data, mime, edge: Math.max(width, height) };
  });
  const result = images.slice();
  const originals: ImageRef[] = [];
  // Count the real encoded bytes. If the frame overflows, reduce the largest
  // images first and stop as soon as the remaining originals fit.
  const frame = route.frameBudget ?? Infinity;
  let total = parts.reduce((sum, p) => sum + p.data.length, 0);
  parts.sort((a, b) => b.data.length - a.data.length);
  for (const part of parts) {
    const available = frame - (total - part.data.length);
    const budget = Math.min(maxEncoded, Math.max(available, Math.floor(frame / parts.length)));
    if (part.data.length <= budget && part.edge <= maxEdge) continue;
    const copy = await compatibleCopy(part.data, part.mime, part.edge, maxEdge, budget);
    result[part.index] = copy;
    originals.push(images[part.index]!);
    total += copy.dataUrl.length - copy.dataUrl.indexOf(',') - 1 - part.data.length;
  }
  if (total > frame) throw new Error('The message is too large for this agent. Send fewer images.');
  if (originals.length) await route.keepImages?.(originals);
  return result;
}
