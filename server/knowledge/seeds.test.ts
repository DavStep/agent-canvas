// This project's own knowledge base: the committed files are the seeds, and each is fit to publish.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { formatEntry, parseEntry } from './entry.ts';
import { scanText } from './scan.ts';
import { SEEDS } from './seeds.ts';
import { MAX_PINNED } from './retrieve.ts';

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../.agent-canvas/knowledge');

describe('seeds', () => {
  it('are the known lessons', () => {
    expect(SEEDS.map((s) => s.id)).toEqual([
      'install-only-from-main', 'no-side-accent-bars', 'do-not-stall-on-sign-off', 'to-look-at-needs-real-artifacts', 'never-pitch-shift-tts',
      // From AGENTS.md's later rules: memory and idle performance, and colour accents.
      'bound-caches-and-polling', 'neutral-surfaces-colour-identifies',
    ]);
    expect(SEEDS.filter((s) => s.pinned).length).toBeLessThanOrEqual(MAX_PINNED);
  });

  it('pass the scan for a published repository', () => {
    for (const s of SEEDS) expect(scanText(formatEntry(s), { inRepo: true }), s.id).toBeNull();
  });

  it('are committed in .agent-canvas/knowledge exactly as seeds.ts has them', async () => {
    for (const s of SEEDS) {
      const text = await fs.readFile(path.join(DIR, `${s.id}.md`), 'utf8');
      expect(text, `${s.id}.md`).toBe(formatEntry(s));
      expect(parseEntry(s.id, text)).toEqual(s);
    }
  });

  it('and every other entry committed there passes the scan too', async () => {
    const names = (await fs.readdir(DIR)).filter((n) => n.endsWith('.md'));
    for (const n of names) expect(scanText(await fs.readFile(path.join(DIR, n), 'utf8'), { inRepo: true }), n).toBeNull();
  });
});
