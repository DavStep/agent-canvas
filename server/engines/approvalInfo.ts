// Read package metadata only when it can describe this exact npm invocation. Never load or run
// project code. A missing, linked, nonregular or oversized manifest simply gives no definition.
import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import path from 'node:path';
import type { ApprovalInfo } from '../../shared/approvalInfo.ts';

/** Decode exactly one literal argv word in a provider-rendered shell wrapper. Adjacent quoted
    pieces are one word. A substitution, operator or extra argument leaves the raw text intact. */
export function literalShellSource(raw: string): string {
  const wrapper = /^(?:[^\s]*\/)?(?:ba|z)?sh -lc (.+)$/s.exec(raw);
  if (!wrapper) return raw;
  const word = wrapper[1]!;
  const pieces = /'([^']*)'|"((?:\\["\\$`]|[^"\\$`])*)"|\\([^\n])|([a-zA-Z0-9_./:@%+=,-]+)/gy;
  let source = '';
  while (pieces.lastIndex < word.length) {
    const piece = pieces.exec(word);
    if (!piece) return raw;
    source += piece[1] ?? piece[2]?.replace(/\\(["\\$`])/g, '$1') ?? piece[3] ?? piece[4];
  }
  return source;
}

export function commandInfo(command: string, shell: string, cwd: string | undefined): ApprovalInfo {
  const info: ApprovalInfo = { kind: 'command', command, shell, cwd };
  const match = /^\s*npm\s+(?:run(?:-script)?\s+([\w:.-]+)|(test|start|stop|restart))(?:\s|$)/.exec(shell);
  if (!match || !cwd || !path.isAbsolute(cwd) || /(?:--prefix|--workspace|\s-w\b|--global|\s-g\b)/.test(shell)) return info;
  const name = match[1] ?? match[2]!;
  let fd: number | undefined;
  try {
    fd = openSync(path.join(cwd, 'package.json'), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > 512 * 1024) return info;
    const buf = Buffer.alloc(stat.size);
    const count = readSync(fd, buf, 0, buf.length, 0);
    const scripts = JSON.parse(buf.toString('utf8', 0, count)).scripts;
    if (scripts && typeof scripts[name] === 'string') {
      info.scripts = Object.fromEntries(
        ['pre' + name, name, 'post' + name]
          .filter((key) => Object.hasOwn(scripts, key) && typeof scripts[key] === 'string')
          .map((key) => [key, scripts[key]])
      );
    }
  } catch {
    /* A manifest is optional. */
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
  return info;
}
