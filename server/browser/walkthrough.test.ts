import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MANIFEST_NAME, readManifest } from '../artifacts/manifest.ts';
import { ArtifactStore } from '../artifacts/store.ts';
import { DOWNLOADS_DIR, EVIDENCE_DIR, evidencePath, noteEvidence, readCaptions, sweepDownloads, writeWalkthrough } from './walkthrough.ts';

let dir = '';
beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'acb-walk-')); });
afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }); });

const manifest = async () => {
  const r = readManifest(await fs.readFile(path.join(dir, MANIFEST_NAME), 'utf8'));
  if (!r.ok) throw new Error(r.issues);
  return r.manifest;
};

describe('evidencePath', () => {
  it('names a new file under browser/ and never an existing one', async () => {
    const a = await evidencePath(dir, 'Settings dialog!', 'page', 'png');
    expect(path.relative(dir, a)).toBe(path.join(EVIDENCE_DIR, 'settings-dialog.png'));
    await fs.writeFile(a, 'x');
    expect(path.basename(await evidencePath(dir, 'Settings dialog!', 'page', 'png'))).toBe('settings-dialog-2.png');
    expect(path.basename(await evidencePath(dir, undefined, 'recording', 'webm'))).toBe('recording.webm');
    // A name cannot leave the folder.
    const out = await evidencePath(dir, '../../etc/passwd', 'page', 'png');
    expect(path.dirname(out)).toBe(path.join(dir, EVIDENCE_DIR));
  });
});

describe('writeWalkthrough', () => {
  it('writes the evidence saved so far, with captions, in Part 1\'s format', async () => {
    const shot = await evidencePath(dir, 'greeted', 'page', 'png');
    await fs.writeFile(shot, 'png');
    await noteEvidence(dir, shot, '  The greeting  ');
    const video = await evidencePath(dir, 'run', 'recording', 'webm');
    await fs.writeFile(video, 'webm');
    await noteEvidence(dir, video, undefined);
    // Noted, then deleted: not listed.
    const gone = await evidencePath(dir, 'gone', 'page', 'png');
    await noteEvidence(dir, gone, 'Never saved');

    const { file } = await writeWalkthrough(dir, { title: 'Greeting works', summary: 'Typed a name.', checks: [{ label: 'greets', status: 'pass', detail: 'Hi Ada' }] }, 'Fallback');
    expect(file).toBe(path.join(dir, MANIFEST_NAME));
    const m = await manifest();
    expect(m.title).toBe('Greeting works');
    expect(m.summary).toBe('Typed a name.');
    expect(m.checks).toEqual([{ label: 'greets', status: 'pass', detail: 'Hi Ada' }]);
    expect(m.media).toEqual([{ file: 'browser/greeted.png', caption: 'The greeting' }, { file: 'browser/run.webm' }]);
    expect((await fs.stat(file)).mode & 0o077).toBe(0);
  });

  it('updates an existing walkthrough: fields given replace, checks replace by label, media are added', async () => {
    await fs.writeFile(path.join(dir, MANIFEST_NAME), JSON.stringify({
      v: 1, title: 'The agent\'s own title', summary: 'Its summary', version: '0.2.30',
      checks: [{ label: 'npm test', status: 'pass' }, { label: 'installed app', status: 'skip' }],
      media: [{ file: 'before.png', caption: 'Before' }],
    }));
    const shot = await evidencePath(dir, 'after', 'page', 'png');
    await fs.writeFile(shot, 'png');
    await noteEvidence(dir, shot, 'After');
    await writeWalkthrough(dir, { version: '0.2.36', checks: [{ label: 'installed app', status: 'pass', detail: 'Version 0.2.36' }] }, 'Fallback');
    const m = await manifest();
    expect(m.title).toBe('The agent\'s own title');
    expect(m.summary).toBe('Its summary');
    expect(m.version).toBe('0.2.36');
    expect(m.checks).toEqual([{ label: 'npm test', status: 'pass' }, { label: 'installed app', status: 'pass', detail: 'Version 0.2.36' }]);
    expect(m.media).toEqual([{ file: 'before.png', caption: 'Before' }, { file: 'browser/after.png', caption: 'After' }]);

    // Written again: nothing doubles.
    await writeWalkthrough(dir, {}, 'Fallback');
    expect((await manifest()).media).toHaveLength(2);
  });

  it('uses the fallback title when nothing names one', async () => {
    await writeWalkthrough(dir, {}, 'Verification in Agent canvas');
    expect((await manifest()).title).toBe('Verification in Agent canvas');
  });

  it('is what the session\'s Walkthrough shows, with no file copied by the agent', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'acb-store-'));
    try {
      const store = new ArtifactStore({ root, home: path.join(root, 'home'), imageSize: () => ({ width: 1, height: 1 }) });
      const own = store.dirOf('s1');
      const shot = await evidencePath(own, 'canvas', 'app', 'png');
      await fs.writeFile(shot, 'png');
      await noteEvidence(own, shot, 'The canvas');
      const video = await evidencePath(own, 'run', 'recording', 'webm');
      await fs.writeFile(video, 'webm');
      await noteEvidence(own, video, 'The run');
      // A page's download is not evidence.
      await fs.mkdir(path.join(own, DOWNLOADS_DIR), { recursive: true });
      await fs.writeFile(path.join(own, DOWNLOADS_DIR, 'report.png'), 'x');
      await writeWalkthrough(own, { title: 'Checked in the browser', version: '0.2.36', checks: [{ label: 'opens', status: 'pass' }] }, 'Fallback');

      const got = await store.get('s1', { cwd: null });
      expect(got.walkthrough).toMatchObject({ title: 'Checked in the browser', version: '0.2.36', source: 'manifest', checks: [{ label: 'opens', status: 'pass' }] });
      const shown = (got.walkthrough?.media ?? []).map((id) => got.media.find((m) => m.id === id)!);
      expect(shown.map((m) => [m.name, m.kind, m.caption])).toEqual([['canvas.png', 'image', 'The canvas'], ['run.webm', 'video', 'The run']]);
      expect(got.media).toHaveLength(2);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});

describe('captions and downloads', () => {
  it('keeps one caption per file and survives a broken captions file', async () => {
    const shot = await evidencePath(dir, 'a', 'page', 'png');
    await noteEvidence(dir, shot, 'First');
    await noteEvidence(dir, shot, 'Second');
    expect(await readCaptions(dir)).toEqual([{ file: 'browser/a.png', caption: 'Second' }]);
    await fs.writeFile(path.join(dir, EVIDENCE_DIR, '.captions.json'), '{not json');
    expect(await readCaptions(dir)).toEqual([]);
  });

  it('removes a page\'s downloads after a day', async () => {
    const folder = path.join(dir, DOWNLOADS_DIR);
    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(path.join(folder, 'old.zip'), 'x');
    await fs.writeFile(path.join(folder, 'new.zip'), 'x');
    const now = Date.now();
    await fs.utimes(path.join(folder, 'old.zip'), new Date(now - 25 * 3600_000), new Date(now - 25 * 3600_000));
    await sweepDownloads(dir, now);
    expect(await fs.readdir(folder)).toEqual(['new.zip']);
  });
});
