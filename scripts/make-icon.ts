// `npm run icon`: the bundle's icon (build/icon.icns, build/icon.png), the canvas agent's planet at
// rest on its tile at every macOS icon size (electron/planetIcon.ts draws it, smooth at 64 px and
// under). It is the Dock's live planet's first frame at rest, so when the app quits, macOS's
// fallback to this icon changes nothing but the motion.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { planetIcon, png } from '../electron/planetIcon.ts';

const outDir = path.resolve(import.meta.dirname, '..', 'build');
fs.mkdirSync(outDir, { recursive: true });
const iconset = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-canvas-icon-')) + '/icon.iconset';
fs.mkdirSync(iconset);
const rendered = new Map<number, Buffer>();
const at = (size: number) => {
  if (!rendered.has(size)) rendered.set(size, png(size, planetIcon(size)));
  return rendered.get(size)!;
};
for (const base of [16, 32, 128, 256, 512]) {
  fs.writeFileSync(path.join(iconset, `icon_${base}x${base}.png`), at(base));
  fs.writeFileSync(path.join(iconset, `icon_${base}x${base}@2x.png`), at(base * 2));
}
fs.writeFileSync(path.join(outDir, 'icon.png'), at(1024));
const made = spawnSync('iconutil', ['-c', 'icns', iconset, '-o', path.join(outDir, 'icon.icns')], { stdio: 'inherit' });
fs.rmSync(path.dirname(iconset), { recursive: true, force: true });
if (made.status !== 0) {
  process.stderr.write('make-icon: iconutil failed\n');
  process.exit(1);
}
process.stdout.write(`make-icon: wrote ${path.join(outDir, 'icon.png')} and icon.icns\n`);
