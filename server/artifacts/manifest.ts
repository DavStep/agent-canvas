// The Walkthrough manifest: a `walkthrough.json` a session (or a tool acting for it: a browser
// agent that records, a reusable workflow) writes into its artifacts folder to say what its
// end-of-task summary is. Data only: a title, the version installed, pass/fail items and media
// with captions. Media are named by file, relative to the manifest's own folder; nothing here is
// an address, markup or code, and the summary is drawn as sanitised Markdown. See AGENTS.md
// "Artifacts".
import { z } from 'zod';
import type { CheckItem, EvidenceOption } from '../../shared/artifacts.ts';

export const MANIFEST_NAME = 'walkthrough.json';
export const MAX_MANIFEST_BYTES = 256 * 1024;

/** A media file beside the manifest: no absolute path, no `..`, no hidden folder. */
const relativeFile = z.string().trim().min(1).max(400).refine((f) => {
  if (f.startsWith('/') || f.startsWith('~') || f.includes('\0') || f.includes('\\')) return false;
  return f.split('/').every((s) => s !== '' && s !== '..' && s !== '.' && !s.startsWith('.'));
}, 'a media file is named relative to the manifest, inside its folder');

const check = z.object({
  label: z.string().trim().min(1).max(200),
  status: z.enum(['pass', 'fail', 'skip']),
  detail: z.string().trim().max(500).optional(),
});

const itemId = z.string().trim().min(1).max(500);
const media = z.object({
  itemId: itemId.optional(),
  option: z.object({ requestId: itemId, questionId: itemId, label: z.string().min(1).max(500) }).optional(),
  file: relativeFile,
  check: z.string().trim().min(1).max(200).optional(),
  caption: z.string().trim().max(300).optional(),
});

export const manifestSchema = z.object({
  /** The format's version; 1 when absent. */
  v: z.literal(1).optional(),
  itemId: itemId.optional(),
  title: z.string().trim().min(1).max(200),
  summary: z.string().trim().max(8000).optional(),
  /** The version installed and checked, as the app names it ("0.2.31"). */
  version: z.string().trim().min(1).max(60).optional(),
  checks: z.array(check).max(100).optional(),
  media: z.array(media).max(60).optional(),
});

export interface WalkthroughManifest {
  itemId?: string;
  title: string;
  summary?: string;
  version?: string;
  checks: CheckItem[];
  media: { file: string; itemId?: string; option?: EvidenceOption; caption?: string; check?: string }[];
}

export type ManifestResult = { ok: true; manifest: WalkthroughManifest } | { ok: false; issues: string };

/** A parsed manifest, or what is wrong with it in one line. */
export function parseManifest(input: unknown): ManifestResult {
  const r = manifestSchema.safeParse(input);
  if (!r.success) {
    return { ok: false, issues: r.error.issues.slice(0, 5).map((i) => `${i.path.join('.') || 'walkthrough'}: ${i.message}`).join('; ') };
  }
  const d = r.data;
  return {
    ok: true,
    manifest: {
      title: d.title,
      ...(d.itemId ? { itemId: d.itemId } : {}),
      ...(d.summary ? { summary: d.summary } : {}),
      ...(d.version ? { version: d.version } : {}),
      checks: (d.checks ?? []).map((c) => ({ label: c.label, status: c.status, ...(c.detail ? { detail: c.detail } : {}) })),
      media: d.media ?? [],
    },
  };
}

/** The manifest in a file's text. */
export function readManifest(text: string): ManifestResult {
  if (text.length > MAX_MANIFEST_BYTES) return { ok: false, issues: 'walkthrough.json is larger than 256 KB' };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (err) {
    return { ok: false, issues: `walkthrough.json is not JSON: ${(err as Error).message}` };
  }
  return parseManifest(json);
}
