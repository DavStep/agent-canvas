import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { RUN_FILE, runDevices, type RunSetup, type RunTarget } from '../shared/projectRun.ts';
import { packageRun, portPlan, type CommandTarget } from './projectRunPorts.ts';
import { checkPreviewUrl } from './preview.ts';

const MAX_BYTES = 65536;
const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/);
const name = z.string().trim().min(1).max(100);
const command = z.string().trim().min(1).max(4096).refine(s => !s.includes('\0'));
const cwd = z.string().max(1024).refine(s => !path.isAbsolute(s) && !s.split('/').includes('..') && !s.includes('\0'), 'Use a folder relative to this project.');
const address = (local: boolean) => z.string().max(4096).refine(s => {
  try { checkPreviewUrl(s, !local); return true; } catch { return false; }
}, local ? 'Use http://localhost:<port> or http://127.0.0.1:<port>.' : 'Use an HTTP(S) address without credentials.');
const device = z.enum(runDevices).optional();
const entry = z.discriminatedUnion('type', [
  z.strictObject({ name, device, type: z.literal('url'), url: address(false) }),
  z.strictObject({ name, device, type: z.literal('web'), command, cwd: cwd.optional(), url: address(true).optional() }),
  z.strictObject({ name, device, type: z.literal('terminal'), command, cwd: cwd.optional() }),
]);
const schema = z.strictObject({ targets: z.record(id, entry.nullable()), default: id.optional() });
const locks: Record<string, string> = { 'pnpm-lock.yaml': 'pnpm', 'yarn.lock': 'yarn', 'bun.lock': 'bun', 'bun.lockb': 'bun', 'package-lock.json': 'npm', 'npm-shrinkwrap.json': 'npm' };
const entryPoints = ['dev.sh', 'server.js', 'server.mjs'] as const;
const mobileConfigs = ['capacitor.config.ts', 'capacitor.config.js', 'capacitor.config.json', 'react-native.config.js', 'react-native.config.cjs', 'app.json', 'app.config.ts', 'app.config.js'];
export const evidenceNames = new Set(['.agent-canvas', 'package.json', '.env.example', ...mobileConfigs, ...Object.keys(locks), ...entryPoints]);
const missing = (e: unknown) => (e as NodeJS.ErrnoException).code === 'ENOENT';

async function regularText(file: string, limit: number): Promise<string | null> {
  let handle;
  try {
    handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > limit) throw new Error(`${path.basename(file)} must be a regular file under ${limit} bytes.`);
    const bytes = Buffer.alloc(stat.size + 1);
    const { bytesRead } = await handle.read(bytes);
    if (bytesRead > stat.size) throw new Error(`${path.basename(file)} changed while being read. Try again.`);
    return bytes.toString('utf8', 0, bytesRead);
  } catch (e) { if (missing(e)) return null; throw e; }
  finally { await handle?.close(); }
}
export async function targetPort(cwd: string, target: CommandTarget) {
  const wrapper = packageRun.exec(target.command);
  let script: string | undefined;
  if (wrapper) {
    try {
      const raw = await regularText(path.join(cwd, 'package.json'), 1024 * 1024);
      const line = raw && JSON.parse(raw)?.scripts?.[wrapper[2]!];
      if (typeof line === 'string') script = line;
    } catch { /* Explicit targets also work without a readable package manifest. */ }
  }
  const explicit = portPlan(target, script);
  if (explicit) return explicit;
  // With no Vite config, the plain dev and preview commands have known defaults.
  // Never execute project configuration to discover a port.
  const vite = /^vite(?:\s+(dev|serve|preview))?(?:\s+--(?:strictPort|host(?:[= ]+(?:localhost|127\.0\.0\.1|0\.0\.0\.0))?))*\s*$/.exec(script ?? target.command);
  if (!vite || wrapper?.[3]) return;
  const files = await fs.readdir(cwd);
  if (files.some(f => /^vite\.config\.[cm]?[jt]s$/.test(f))) return;
  return portPlan(target, script, vite[1] === 'preview' ? 4173 : 5173);
}

export async function configDirectory(root: string) {
  const dir = path.join(root, '.agent-canvas');
  try { if (!(await fs.lstat(dir)).isDirectory()) throw new Error('.agent-canvas must be a directory inside this project.'); }
  catch (e) { if (missing(e)) return null; throw e; }
  return dir;
}

async function hasMobileConfig(root: string, names: Set<string>) {
  if ([...names].some(n => n.startsWith('capacitor.config.') || n.startsWith('react-native.config.'))) return true;
  try {
    if (names.has('app.json') && JSON.parse(await regularText(path.join(root, 'app.json'), MAX_BYTES) ?? '{}')?.expo) return true;
    for (const file of ['app.config.ts', 'app.config.js']) {
      if (!names.has(file)) continue;
      const source = await regularText(path.join(root, file), MAX_BYTES);
      if (source && /['"](?:expo|@expo)\/config['"]|\bexpo\s*:/.test(source)) return true;
    }
  } catch { /* Ambiguous or unreadable config leaves shape detection to the guest. */ }
  return false;
}

async function discover(root: string) {
  const files = await Promise.all([...evidenceNames].filter(n => n !== '.agent-canvas').map(async n => {
    try { return (await fs.lstat(path.join(root, n))).isFile() ? n : null; }
    catch (e) { if (missing(e)) return null; throw e; }
  }));
  const names = new Set(files.filter(n => n !== null));
  const raw = names.has('package.json') ? await regularText(path.join(root, 'package.json'), 1024 * 1024) : null;
  const pkg = raw ? JSON.parse(raw) : {};
  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };
  const mobile = ['expo', 'react-native', 'react-native-web', '@capacitor/core'].some(key => key in deps)
    || await hasMobileConfig(root, names);
  const managers = new Set([...names].map(n => locks[n]).filter(Boolean));
  const declared = typeof pkg?.packageManager === 'string' && /^(npm|yarn|pnpm|bun)@/.exec(pkg.packageManager)?.[1];
  const pm = declared || (managers.size <= 1 ? [...managers][0] ?? 'npm' : null);
  const targets = new Map<string, RunTarget>();
  const add = (t: RunTarget) => targets.set(t.id, t);
  if (pm) for (const script of ['dev', 'start', 'serve', 'preview', 'test']) {
    const line = pkg?.scripts?.[script];
    if (typeof line !== 'string' || !line.trim()) continue;
    // Desktop launchers and unknown commands still have useful terminal output. Only web
    // entry points opt into automatic loopback preview discovery.
    const web = /\b(vite|next|nuxt|astro|webpack-dev-server|react-scripts|http-server|serve|ng serve)\b/.test(line)
      || /\bexpo\b[^;&|]*\s--web\b|\breact-native(?:-web|\s+web)\b/.test(line);
    add({ id: script, name: script === 'dev' ? 'Local' : script[0]!.toUpperCase() + script.slice(1), type: web ? 'web' : 'terminal', command: `${pm} run ${script}` });
  }
  if (![...targets.keys()].some(k => k !== 'test')) {
    for (const file of entryPoints) if (names.has(file)) add({ id: file, name: file, type: file === 'dev.sh' ? 'terminal' : 'web',
      command: file === 'dev.sh' ? 'sh dev.sh' : `node ${file}` });
  }
  if (typeof pkg?.homepage === 'string') {
    try { add({ id: 'homepage', name: 'Homepage', type: 'url', url: checkPreviewUrl(pkg.homepage, true) }); } catch { /* relative homepages are ambiguous */ }
  }
  // Only documented public environment addresses, never the project's actual .env files.
  const example = names.has('.env.example') ? await regularText(path.join(root, '.env.example'), MAX_BYTES) : null;
  for (const match of (example ?? '').matchAll(/^\s*(STAGING|PRODUCTION|LOCAL)_URL\s*=\s*["']?(https?:\/\/[^\s"'#]+)["']?\s*(?:#.*)?$/gm)) {
    const label = match[1]!.toLowerCase();
    try {
      add({ id: label + '-url', name: label[0]!.toUpperCase() + label.slice(1), type: 'url', url: checkPreviewUrl(match[2]!, true) });
    } catch { /* Templates can contain placeholders. */ }
  }
  return { targets, mobile, evidence: [raw, mobile, [...targets.values()], ...[...names].sort()], hint: pm ? undefined : 'Several package managers have lockfiles. Set packageManager in package.json or add an explicit target.' };
}

export async function readSetup(root: string, draft?: string): Promise<RunSetup> {
  let text: string | null = null;
  try {
    const dir = await configDirectory(root);
    text = draft ?? (dir ? await regularText(path.join(root, RUN_FILE), MAX_BYTES) : null);
    if (text !== null && Buffer.byteLength(text) > MAX_BYTES) throw new Error('Run setup exceeds 64 KiB.');
    const parsed = schema.safeParse(text === null ? { targets: {} } : JSON.parse(text));
    if (!parsed.success) {
      const issue = parsed.error.issues[0]!;
      throw new Error(`${issue.path.join('.') || 'run.json'}: ${issue.message}`);
    }
    // A broken manifest must not prevent the owner defining independent, explicit targets.
    const discovered = await discover(root).catch((e: Error) => ({ targets: new Map<string, RunTarget>(), mobile: false, evidence: [], hint: e.message }));
    const { targets, mobile, evidence, hint } = discovered;
    for (const [id, value] of Object.entries(parsed.data.targets)) {
      if (value === null) targets.delete(id);
      else targets.set(id, { ...value, id });
    }
    if (mobile) for (const [id, target] of targets) {
      if (target.type === 'web' && !target.device) targets.set(id, { ...target, device: 'phone' });
    }
    const defaultId = parsed.data.default;
    if (defaultId && !targets.has(defaultId)) throw new Error(`Default target "${defaultId}" is missing.`);
    const revision = createHash('sha256').update(JSON.stringify([text, evidence])).digest('hex');
    return { text, revision, targets: [...targets.values()].sort((a,b) => Number(b.id === defaultId) - Number(a.id === defaultId)), defaultId, ...(hint && !targets.size ? { error: hint } : {}) };
  } catch (e) { return { text, targets: [], revision: '', error: (e as Error).message }; }
}

export async function saveSetup(root: string, previous: string | null, text: string) {
  const next = await readSetup(root, text);
  if (!next.revision) throw new Error(next.error);
  await fs.mkdir(path.join(root, '.agent-canvas'), { recursive: true });
  const dir = await configDirectory(root);
  if (!dir) throw new Error('Setup folder was removed. Open Edit again.');
  const dest = path.join(dir, 'run.json');
  if (await regularText(dest, MAX_BYTES) !== previous) throw new Error('Setup changed on disk. Reopen Edit to review the latest version.');
  const tmp = path.join(dir, `.run-${randomUUID()}.tmp`);
  await fs.writeFile(tmp, text, { flag: 'wx', mode: 0o600 });
  try { await fs.rename(tmp, dest); } finally { await fs.rm(tmp, { force: true }); }
}
