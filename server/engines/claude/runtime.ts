import { execFile } from 'node:child_process';
import { realpath, stat } from 'node:fs/promises';
import { promisify } from 'node:util';
import type { ModelOption } from '../../../shared/chat.ts';
import { findProgram } from '../acp/which.ts';
import { bundledExecutable, unpackedPath, type ModelInfo } from './sdk.ts';

export interface ClaudeRuntime { path: string; revision: string }
export type ResolveClaude = () => Promise<ClaudeRuntime>;

async function identify(file: string): Promise<ClaudeRuntime> {
  const path = await realpath(file);
  const s = await stat(path);
  return { path, revision: JSON.stringify([path, s.dev, s.ino, s.size, s.mtimeMs]) };
}

/** Recheck symlinks and in-place replacements on every read and launch. Only cache the
 * version comparison, never capabilities. Older CLIs may lack SDK initialization fields. */
export function claudeResolver(env: Record<string, string>, bundled = bundledExecutable()): ResolveClaude {
  let last: { key: string; result: Promise<ClaudeRuntime> } | undefined;
  async function version(runtime: ClaudeRuntime) {
    const { stdout } = await promisify(execFile)(runtime.path, ['--version'], {
      env, cwd: env.HOME, timeout: 1800, maxBuffer: 4096,
    });
    const match = /^(\d+\.\d+\.\d+) \(Claude Code\)$/.exec(stdout.trim());
    if (!match) throw new Error('Unknown Claude CLI version.');
    return match[1]!;
  }
  return async () => {
    const file = await findProgram('claude', env.PATH ?? '');
    const base = bundled && await identify(unpackedPath(bundled) ?? bundled);
    const cli = file && await identify(file).catch(() => null);
    if (!cli) {
      if (!base) throw new Error('Claude Code is unavailable.');
      return base;
    }
    if (!base || cli.revision === base.revision) return cli;
    const key = cli.revision + base.revision;
    if (last?.key === key) return last.result;
    const result = Promise.all([version(cli), version(base)]).then(([a, b]) =>
      a.localeCompare(b, 'en', { numeric: true }) >= 0 ? cli : base
    ).catch(() => {
      if (last?.key === key) last = undefined;
      return base;
    });
    last = { key, result };
    return result;
  };
}

/** The selector may be a moving alias. Only the provider can resolve it to a wire id.
 * An older runtime may also return exact ids directly, without resolvedModel. */
export function claudeModels(rows: readonly ModelInfo[]): ModelOption[] {
  return rows.flatMap(row => {
    const id = row.resolvedModel ?? (/^claude-.+\d/.test(row.value) ? row.value : '');
    if (!id || id === 'default' || row.supportsEffort === false || !row.supportedEffortLevels?.length) return [];
    return [{ id, label: row.displayName || id, isDefault: row.value === 'default', efforts: row.supportedEffortLevels }];
  });
}
