// What the browser tools leave in a session's artifacts folder (AGENTS.md "Artifacts"): its
// screenshots and recordings under `browser/`, and, when a walkthrough is declared (the
// browser_walkthrough tool, or app_verify's result), the session's `walkthrough.json` in Part 1's
// format (server/artifacts/manifest.ts). An existing manifest is kept: what is given replaces only
// the fields given, checks are replaced by label, and media are added.
import fs from 'node:fs/promises';
import path from 'node:path';
import type { CheckItem } from '../../shared/artifacts.ts';
import { MANIFEST_NAME, parseManifest, readManifest, type WalkthroughManifest } from '../artifacts/manifest.ts';

/** Where the tools save, inside the session's folder. */
export const EVIDENCE_DIR = 'browser';
/** Files a page downloaded: a hidden folder, so they are never read as evidence. */
export const DOWNLOADS_DIR = '.browser-downloads';
const CAPTIONS = '.captions.json';
const DOWNLOADS_KEEP_MS = 24 * 3600_000;

export interface EvidenceFile { file: string; caption?: string }

const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);

/** A new file under `<dir>/browser/` that overwrites nothing: `<name>.png`, `<name>-2.png`, … */
export async function evidencePath(dir: string, name: string | undefined, fallback: string, ext: 'png' | 'webm'): Promise<string> {
  const base = slug(name ?? '') || fallback;
  const folder = path.join(dir, EVIDENCE_DIR);
  await fs.mkdir(folder, { recursive: true, mode: 0o700 });
  for (let n = 1; n < 500; n++) {
    const file = path.join(folder, `${base}${n === 1 ? '' : `-${n}`}.${ext}`);
    if (!(await fs.stat(file).then(() => true, () => false))) return file;
  }
  return path.join(folder, `${base}-${Date.now().toString(36)}.${ext}`);
}

/** The captions given with screenshots and recordings so far, kept beside them so a walkthrough
    written later (or after a restart) still has them. */
export async function readCaptions(dir: string): Promise<EvidenceFile[]> {
  try {
    const v: unknown = JSON.parse(await fs.readFile(path.join(dir, EVIDENCE_DIR, CAPTIONS), 'utf8'));
    if (!Array.isArray(v)) return [];
    return v.flatMap((e): EvidenceFile[] => {
      const o = e as { file?: unknown; caption?: unknown };
      return typeof o?.file === 'string' ? [{ file: o.file, ...(typeof o.caption === 'string' ? { caption: o.caption } : {}) }] : [];
    });
  } catch { return []; }
}

/** Notes a saved file (relative to the session's folder) and its caption. */
export async function noteEvidence(dir: string, file: string, caption: string | undefined): Promise<void> {
  const rel = path.relative(dir, file);
  const known = (await readCaptions(dir)).filter((e) => e.file !== rel);
  known.push({ file: rel, ...(caption?.trim() ? { caption: caption.trim().slice(0, 300) } : {}) });
  await fs.writeFile(path.join(dir, EVIDENCE_DIR, CAPTIONS), JSON.stringify(known.slice(-200), null, 2), { mode: 0o600 }).catch(() => {});
}

export interface WalkthroughPatch {
  title?: string | undefined;
  summary?: string | undefined;
  version?: string | undefined;
  checks?: CheckItem[] | undefined;
}

/** Writes or updates the session's walkthrough.json with what is given and the evidence saved so
    far. `fallbackTitle` names it when neither the patch nor an existing manifest does. */
export async function writeWalkthrough(dir: string, patch: WalkthroughPatch, fallbackTitle: string): Promise<{ file: string; manifest: WalkthroughManifest }> {
  const file = path.join(dir, MANIFEST_NAME);
  const before = await fs.readFile(file, 'utf8').then(readManifest, () => null);
  const old: WalkthroughManifest | null = before?.ok ? before.manifest : null;
  const saved = await readCaptions(dir);
  const present: EvidenceFile[] = [];
  for (const e of saved) if (await fs.stat(path.join(dir, e.file)).then((s) => s.isFile(), () => false)) present.push(e);
  const media = [...(old?.media ?? []).filter((m) => !present.some((e) => e.file === m.file)), ...present.map(e => ({ ...old?.media.find(m => m.file === e.file), ...e }))].slice(-60);
  const checks = [...(old?.checks ?? []).filter((c) => !(patch.checks ?? []).some((n) => n.label === c.label)), ...(patch.checks ?? [])].slice(-100);
  const next = parseManifest({
    v: 1,
    itemId: old?.itemId,
    title: (patch.title?.trim() || old?.title || fallbackTitle).slice(0, 200),
    ...(patch.summary?.trim() ?? old?.summary ? { summary: (patch.summary?.trim() || old?.summary)!.slice(0, 8000) } : {}),
    ...(patch.version?.trim() ?? old?.version ? { version: (patch.version?.trim() || old?.version)!.slice(0, 60) } : {}),
    checks,
    media,
  });
  if (!next.ok) throw new Error(`The walkthrough was not written: ${next.issues}`);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  await fs.writeFile(file, `${JSON.stringify({ v: 1, ...next.manifest }, null, 2)}\n`, { mode: 0o600 });
  return { file, manifest: next.manifest };
}

/** Removes downloads older than a day, when a session's browser starts. */
export async function sweepDownloads(dir: string, now: number): Promise<void> {
  const folder = path.join(dir, DOWNLOADS_DIR);
  const entries = await fs.readdir(folder).catch(() => []);
  for (const name of entries) {
    const file = path.join(folder, name);
    const stat = await fs.stat(file).catch(() => null);
    if (stat && now - stat.mtimeMs > DOWNLOADS_KEEP_MS) await fs.rm(file, { recursive: true, force: true }).catch(() => {});
  }
}
