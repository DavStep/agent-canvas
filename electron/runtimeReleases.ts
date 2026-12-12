// Only release metadata is read here. Installation commands belong to runtimes.ts.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { RuntimeAvailability } from '../shared/runtimes.ts';

const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*))?(?:\+[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*)?$/;
export function releaseVersion(value: unknown): string {
  const match = typeof value === 'string' && value.length <= 128 && VERSION.exec(value);
  if (!match || match[4]?.split('.').some(part => /^0\d+$/.test(part))) throw new Error('The release source returned an unrecognized version.');
  return match[0];
}

export function compareRuntimeVersions(a: string, b: string): number {
  const [, aa, ab, ac, ap] = VERSION.exec(releaseVersion(a))!;
  const [, ba, bb, bc, bp] = VERSION.exec(releaseVersion(b))!;
  const partsA = [aa!, ab!, ac!, ...(ap?.split('.') ?? [])];
  const partsB = [ba!, bb!, bc!, ...(bp?.split('.') ?? [])];
  for (let i = 0; i < Math.max(partsA.length, partsB.length); i++) {
    const l = partsA[i], r = partsB[i];
    if (l === r) continue;
    // A plain release follows its prereleases; alpha.1 precedes alpha.1.1.
    if (l === undefined) return ap ? -1 : 1;
    if (r === undefined) return bp ? 1 : -1;
    const ln = /^\d+$/.test(l), rn = /^\d+$/.test(r);
    if (ln !== rn) return ln ? -1 : 1;
    if (ln && l.length !== r.length) return l.length - r.length;
    return l < r ? -1 : 1;
  }
  return 0;
}

export const compareRelease = (installed: string, target: string): RuntimeAvailability =>
  compareRuntimeVersions(target, installed) > 0 ? { state: 'available', target } : { state: 'current' };

type Lookup = (url: string) => Promise<string>;
type Command = (args: string[]) => Promise<string>;

/** Doctor resolves the effective channel, including managed settings and the channel chosen at install. */
export async function claudeRelease(installed: string, doctor: Command, lookup: Lookup, settingsFiles: string[]): Promise<RuntimeAvailability> {
  const report = await doctor(['doctor']);
  if (/^Auto-updates:.*\bDISABLE_UPDATES\b/im.test(report)) return { state: 'pinned', reason: 'Claude updates are disabled by policy.' };
  const channel = /^Auto-update channel:\s*(stable|latest)\s*$/im.exec(report)?.[1]?.toLowerCase();
  if (!channel) throw new Error('Claude Code did not report its release channel.');
  const target = releaseVersion((await lookup('https://downloads.claude.ai/claude-code-releases/' + channel)).trim());
  const availability = compareRelease(installed, target);
  if (availability.state === 'available') {
    for (const file of settingsFiles) {
      const raw = await readFile(file, 'utf8').catch(err => { if (err.code === 'ENOENT') return null; throw err; });
      if (raw === null) continue;
      const settings = JSON.parse(raw);
      if ((settings.minimumVersion && compareRuntimeVersions(target, settings.minimumVersion) < 0) ||
        (settings.requiredMaximumVersion && compareRuntimeVersions(target, settings.requiredMaximumVersion) > 0))
        return { state: 'pinned', reason: 'The channel release is outside this installation’s version policy.' };
    }
  }
  return availability;
}

/** Use the owning npm's registry, tag configuration and credentials, with a fresh metadata read. */
export async function npmRelease(installed: string, pkg: string, npm: Command): Promise<RuntimeAvailability> {
  const configured = (await npm(['config', 'get', 'tag'])).trim();
  const pre = VERSION.exec(releaseVersion(installed))![4]?.split('.')[0];
  const tag = configured === 'latest' && pre ? pre : configured;
  if (!/^[a-z][\w.-]*$/i.test(tag)) throw new Error('Could not identify the npm release tag.');
  const tags = JSON.parse(await npm(['view', pkg, 'dist-tags', '--json', '--prefer-online', '--fetch-retries=0']));
  if (!Object.hasOwn(tags, tag)) throw new Error('The npm registry did not publish the selected tag (' + tag + ').');
  return compareRelease(installed, releaseVersion(tags[tag]));
}

export interface BrewInstall { prefix: string; kind: 'formula' | 'cask'; name: string; keg: string }

export function brewInstall(resolved: string, provider: string): BrewInstall | null {
  const m = /^(.+)\/(Cellar|Caskroom)\/(codex(?:@[\w.-]+)?|claude-code(?:@[\w.-]+)?)\/([^/]+)\/.+$/.exec(resolved);
  if (!m || m[3]!.split('@')[0] !== (provider === 'codex' ? 'codex' : 'claude-code')) return null;
  return { prefix: m[1]!, kind: m[2] === 'Cellar' ? 'formula' : 'cask', name: m[3]!, keg: m[4]! };
}

export function brewVersion(value: string) {
  const [base, revision = '0'] = value.split('_');
  if (!base || !/^\d+$/.test(revision) || value.split('_').length > 2) throw new Error('Unrecognized Homebrew package version.');
  return { base: releaseVersion(base), revision: Number(revision) };
}

export async function brewRelease(install: BrewInstall, version: string, brew: Command, lookup: Lookup): Promise<RuntimeAvailability> {
  const { kind, name, keg } = install;
  const formula = kind === 'formula';
  const info = JSON.parse(await brew(['info', '--json=v2', '--' + kind, name]));
  const record = (formula ? info.formulae : info.casks)?.find((r: { name?: string; token?: string }) => (formula ? r.name : r.token) === name);
  if (!record || (formula ? !record.installed?.some((r: { version?: string }) => r.version === keg) : record.installed !== keg))
    throw new Error('Homebrew could not confirm this installed package.');
  if (record.pinned === true) return { state: 'pinned', reason: 'Pinned in Homebrew at ' + keg + '.' };
  if (record.tap !== (formula ? 'homebrew/core' : 'homebrew/cask')) throw new Error('A fresh release could not be verified for this Homebrew tap.');
  // brew info may have old release metadata even after a successful read. The
  // installation and pin come from the prefix; the target comes from the live catalog.
  const remote = JSON.parse(await lookup('https://formulae.brew.sh/api/' + kind + '/' + encodeURIComponent(name) + '.json'));
  if ((formula ? remote.name : remote.token) !== name || remote.disabled ||
    Object.values(remote.variations ?? {}).some(v => v && typeof v === 'object' && ('version' in v || 'versions' in v || 'revision' in v)))
    throw new Error('Could not verify an applicable Homebrew release.');
  const target = releaseVersion(formula ? remote.versions?.stable : remote.version);
  const installed = brewVersion(keg);
  if (compareRuntimeVersions(version, installed.base) !== 0) throw new Error('The executable and Homebrew report different installed versions.');
  if (formula && !Number.isSafeInteger(remote.revision)) throw new Error('Homebrew did not report a package revision.');
  const revision = formula ? remote.revision : 0;
  const order = compareRuntimeVersions(target, version);
  return order > 0 || (order === 0 && revision > installed.revision)
    ? { state: 'available', target: revision ? target + '_' + revision : target } : { state: 'current' };
}

export const claudeSettingsFiles = (home: string, configDir?: string) => [
  path.join(configDir || path.join(home, '.claude'), 'settings.json'), '/Library/Application Support/ClaudeCode/managed-settings.json',
];
