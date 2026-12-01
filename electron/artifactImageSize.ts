// Read metadata only when indexing evidence. A PNG needs just its IHDR; for other formats
// ImageIO's sips reads dimensions without bringing a decoded bitmap into the Electron main process.
import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
export async function artifactImageSize(file: string) {
  try {
    if (/\.png$/i.test(file)) {
      const handle = await fs.open(file, 'r');
      try {
        const header = Buffer.alloc(24);
        const { bytesRead } = await handle.read(header);
        if (bytesRead === 24 && header.readUInt32BE(0) === 0x89504e47 && header.toString('ascii', 12, 16) === 'IHDR') {
          return { width: header.readUInt32BE(16), height: header.readUInt32BE(20) };
        }
      } finally { await handle.close(); }
    }
    const { stdout } = await run('/usr/bin/sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', file], { timeout: 3000 });
    const width = Number(/pixelWidth: (\d+)/.exec(stdout)?.[1]), height = Number(/pixelHeight: (\d+)/.exec(stdout)?.[1]);
    return width > 0 && height > 0 ? { width, height } : null;
  } catch { return null; }
}
