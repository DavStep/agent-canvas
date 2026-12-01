// One disk-cached thumbnail per media revision. In particular, a gallery never mounts video
// players just to extract posters. Serialize cache misses to bound concurrent decoders.
import { nativeImage } from 'electron';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const WIDTH = 480;
async function makeThumbnail(file: string, video: boolean): Promise<Buffer> {
  if (video) {
    // WebM often has no Quick Look provider. Prefer an installed decoder for frame-accurate
    // posters, then fall back to the system thumbnail provider for supported containers.
    for (const bin of ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg']) {
      try {
        const { stdout } = await run(bin, ['-v', 'error', '-nostdin', '-protocol_whitelist', 'file,pipe',
          '-format_whitelist', 'matroska,webm,mov,mp4,m4a,3gp,3g2,mj2,ogg', '-i', file, '-map', '0:v:0', '-frames:v', '1',
          '-vf', 'scale=480:480:force_original_aspect_ratio=decrease', '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1'],
        { encoding: 'buffer', timeout: 8000, maxBuffer: 2 * 1024 * 1024 });
        if (stdout.length) return stdout;
      } catch { /* Try the next decoder. */ }
    }
  }
  const img = await nativeImage.createThumbnailFromPath(file, { width: WIDTH, height: WIDTH });
  if (img.isEmpty()) throw new Error('Preview unavailable');
  const { width, height } = img.getSize();
  const preview = Math.max(width, height) <= WIDTH ? img : img.resize(width >= height ? { width: WIDTH } : { height: WIDTH });
  return preview.toJPEG(85);
}

export function artifactThumbnails() {
  let queue = Promise.resolve();
  const pending = new Map<string, Promise<string>>();
  return async (dir: string, file: string, id: string, at: number, video: boolean): Promise<string> => {
    const out = path.join(dir, 'thumbs', `${id}-${Math.round(at)}.jpg`);
    if (await fs.stat(out).then(s => s.isFile(), () => false)) return out;
    const existing = pending.get(out);
    if (existing) return existing;
    const task = queue.then(async () => {
      const bytes = await makeThumbnail(file, video);
      await fs.mkdir(path.dirname(out), { recursive: true, mode: 0o700 });
      const tmp = out + '.' + randomUUID();
      try {
        await fs.writeFile(tmp, bytes, { mode: 0o600, flag: 'wx' });
        await fs.rename(tmp, out);
      } finally { await fs.rm(tmp, { force: true }); }
      return out;
    }).finally(() => pending.delete(out));
    pending.set(out, task);
    queue = task.then(() => {}, () => {});
    return task;
  };
}
