import { readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { isBuiltin } from 'node:module';
import { build } from 'esbuild';
import { expect, it } from 'vitest';

it('keeps shared and renderer code browser-safe and platform adapters independent', async () => {
  const root = resolve(import.meta.dirname, '..');
  const areas = ['shared', 'web/src', 'server', 'electron'];
  const entryPoints = areas.flatMap(area =>
    readdirSync(join(root, area), { recursive: true, encoding: 'utf8' })
      .filter(file => /\.[cm]?tsx?$/.test(file) && !/\.(?:test|fixture|d)\.|(^|\/)protocol\//.test(file))
      .map(file => join(area, file)));
  // Read the imports left after stripping types, without resolving or executing any module.
  const { metafile } = await build({ absWorkingDir: root, entryPoints, write: false, metafile: true,
    format: 'esm', outdir: 'out', entryNames: '[dir]/[name]-[hash]', bundle: true, external: ['*'], logLevel: 'silent' });
  const violations: string[] = [];
  for (const { entryPoint, imports } of Object.values(metafile.outputs)) {
    if (!entryPoint) continue;
    const area = entryPoint.split('/')[0];
    const allowed = [area, 'shared', 'package.json', ...(area === 'electron' ? ['server'] : [])];
    for (const { path } of imports) {
      const target = path.startsWith('.') ? relative(root, resolve(root, dirname(entryPoint), path)).split('/')[0] : null;
      const browser = area === 'shared' || area === 'web';
      if ((target && !allowed.includes(target)) || (browser && isBuiltin(path)) ||
          (area !== 'electron' && path === 'electron')) violations.push(entryPoint + ' → ' + path);
    }
  }
  expect(violations).toEqual([]);
});
