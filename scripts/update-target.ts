// Capture the exact candidate before waiting. A rebuild while waiting must
// never silently substitute a different archive for this receipt.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { BUILT_APP } from './install-plan.ts';
import { bundleRelease } from './bundle-version.ts';
import { isTarget } from '../shared/activation.ts';

const { version, releaseBuild: build } = bundleRelease(BUILT_APP);
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const hash = createHash('sha256');
for await (const data of createReadStream(join(BUILT_APP, 'Contents/Resources/app.asar'))) hash.update(data);
const target = { version, build, revision, sha256: hash.digest('hex') };
if (!isTarget(target)) throw new Error('Incomplete update target');
console.log(JSON.stringify(target));
