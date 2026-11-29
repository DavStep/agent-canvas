import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { answerClues, commandFiles, findLook, type LookClues } from './look.ts';

const T0 = Date.parse('2026-11-28T19:00:00Z');
const T1 = T0 + 20 * 60_000;

/** A small disk: each path's kind and modification time. */
function disk(entries: Record<string, { dir?: true; mtime?: number }>) {
  const stat = async (file: string) => {
    const e = entries[file];
    return e ? { isFile: () => !e.dir, isDirectory: () => !!e.dir, mtimeMs: e.mtime ?? T0 + 60_000 } : null;
  };
  const list = async (dir: string) => Object.keys(entries).filter((p) => p.startsWith(`${dir}/`) && !p.slice(dir.length + 1).includes('/')).map((p) => p.slice(dir.length + 1));
  return { stat, list, home: '/Users/me' };
}
const clues = (patch: Partial<LookClues>): LookClues => ({ start: T0, end: T1, files: [], inline: 0, answer: '', ...patch });

describe('look: what a finished turn made to look at', () => {
  it('cached previews release the long answers that supplied their URLs', () => {
    // Isolate the heap measurement from Vitest and keep all 160 entries inside the cache.
    const script = `
      import { findLook } from ${JSON.stringify(new URL('./look.ts', import.meta.url).href)};
      global.gc();
      const start = process.memoryUsage().heapUsed;
      for (let i = 0; i < 160; i++) {
        const url = 'http://localhost:4000/' + i;
        const items = await findLook({ start: i, end: i + 1, files: [], inline: 0, answer: 'p'.repeat(350000) + '\\nPreview ' + url });
        if (items[0]?.url !== url) throw new Error('missing preview');
      }
      global.gc();
      console.log(process.memoryUsage().heapUsed - start);
    `;
    const bytes = Number(execFileSync(process.execPath, ['--expose-gc', '--import', 'tsx', '--input-type=module', '-e', script], { encoding: 'utf8' }));
    // Keeping the source strings retains more than 50 MiB. Allow room for Node and its JIT.
    expect(bytes).toBeLessThan(12 * 1024 * 1024);
  });

  it('plans are not things to look at: future-tense sentences give no paths or previews', () => {
    const { paths, previews } = answerClues([
      'I started the install; the app will quit and reopen.',
      "After the relaunch I'll save the screenshots to `/tmp/verify-ring2/after`.",
      'Then I will open http://localhost:5173 to check.',
    ].join(' '));
    expect(paths).toEqual([]);
    expect(previews).toEqual([]);
  });

  it('a folder the answer points to lists the images written into it during the turn', async () => {
    const d = disk({
      '/tmp/verify-ring2/after': { dir: true },
      '/tmp/verify-ring2/after/globe-64.png': {},
      '/tmp/verify-ring2/after/globe-large.png': {},
      '/tmp/verify-ring2/after/notes.txt': {},
      '/tmp/verify-ring2/after/old.png': { mtime: T0 - 86_400_000 },
    });
    const items = await findLook(clues({ answer: 'Screenshots are in `/tmp/verify-ring2/after`: the ring now clears the ball.' }), d);
    expect(items).toEqual([
      { kind: 'image', path: '/tmp/verify-ring2/after/globe-64.png' },
      { kind: 'image', path: '/tmp/verify-ring2/after/globe-large.png' },
    ]);
    // The same folder named as where screenshots will go is nothing yet.
    expect(await findLook(clues({ answer: "After the relaunch I'll save the screenshots to `/tmp/verify-ring2/after`." }), d)).toEqual([]);
  });

  it('a path to a file that does not exist, or was written before the turn, is nothing to look at', async () => {
    const d = disk({ '/tmp/a/old.png': { mtime: T0 - 3_600_000 } });
    expect(await findLook(clues({ answer: 'Screenshots: /tmp/a/missing.png and /tmp/a/old.png.' }), d)).toEqual([]);
    // The word "screenshots" alone is nothing either.
    expect(await findLook(clues({ answer: 'Updated the screenshots section of the README.' }), d)).toEqual([]);
  });

  it('a video a command recorded, and an image the turn wrote, count; the owner\'s attachments do not', async () => {
    const d = disk({ '/Users/me/rec/flow.mp4': {}, '/Users/me/.agent-canvas/attachments/2026-11-28-x/1.png': {} });
    expect(commandFiles('screencapture -v ~/rec/flow.mp4 && echo ok')).toEqual(['~/rec/flow.mp4']);
    const items = await findLook(clues({ files: ['~/rec/flow.mp4', '/Users/me/.agent-canvas/attachments/2026-11-28-x/1.png'] }), d);
    expect(items).toEqual([{ kind: 'video', path: '/Users/me/rec/flow.mp4' }]);
  });

  it('a preview given as running counts; one stopped or still to come does not', async () => {
    const d = disk({});
    expect(await findLook(clues({ answer: 'The dashboard runs at http://localhost:5173/charts — the new chart is on top.' }), d))
      .toEqual([{ kind: 'preview', url: 'http://localhost:5173/charts' }]);
    expect(await findLook(clues({ answer: 'I stopped the dev server at http://localhost:5173.' }), d)).toEqual([]);
    expect(await findLook(clues({ answer: "Once the build ends I'll start it at http://localhost:5173." }), d)).toEqual([]);
  });

  it('screenshots tools returned inline are listed as such', async () => {
    expect(await findLook(clues({ inline: 2 }), disk({}))).toEqual([{ kind: 'image' }, { kind: 'image' }]);
  });
});
