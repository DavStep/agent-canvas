import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { inProject, projectFolders } from '../server/agent/projectFolders.ts';
import type { QueuedRun } from '../shared/runs.ts';
import { confine, isInside } from './files.ts';

/** Keep the project association of direct handoffs, which have no queued-run record. */
export function mindBoardSources(options: {
  attachmentDir: string; grantsDir: string; cwd(id: string): string | undefined; runs(): readonly QueuedRun[];
  artifactFile(session: string, media: string): Promise<{ file: string } | null>;
  artifactList(session: string): Promise<{ id: string; name: string; kind: string }[]>;
}) {
  const receipt = (root: string, file: string) => path.join(options.grantsDir, createHash('sha256').update(JSON.stringify([root, file])).digest('hex'));
  async function checkSession(root: string, session: string) {
    const cwd = options.cwd(session);
    if (!cwd || !await inProject(cwd, await projectFolders(root))) throw new Error('Choose a session in this project.');
  }
  return {
    async grant(root: string, files: readonly { path: string }[]) {
      if (!files.length) return;
      await fs.mkdir(options.grantsDir, { recursive: true, mode: 0o700 });
      for (const f of files) await fs.writeFile(receipt(root, f.path), '', { mode: 0o600 });
    },
    async attachment(root: string, file: string) {
      if (!path.isAbsolute(file) || !isInside(options.attachmentDir, file)) return null;
      const roots = await projectFolders(root);
      let allowed = false;
      for (const r of roots) if (await fs.access(receipt(r, file)).then(() => true, () => false)) { allowed = true; break; }
      if (!allowed) for (const run of options.runs()) {
        if (!run.attachments?.some(a => a.path === file)) continue;
        const cwd = run.target.kind === 'session' ? options.cwd(run.target.id) : run.target.cwd;
        if (cwd && await inProject(cwd, roots)) { allowed = true; break; }
      }
      return allowed ? confine(await fs.realpath(options.attachmentDir), [path.relative(options.attachmentDir, file)]) : null;
    },
    async artifact(root: string, session: string, media: string) {
      await checkSession(root, session);
      return (await options.artifactFile(session, media))?.file ?? null;
    },
    async list(root: string, session: string) {
      await checkSession(root, session);
      return (await options.artifactList(session)).map(({ id, name, kind }) => ({ session, media: id, name, kind }));
    },
  };
}
