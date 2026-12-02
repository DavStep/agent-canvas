import { execFile } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import net, { type AddressInfo } from 'node:net';
import path from 'node:path';
import { promisify } from 'node:util';
import type { PortListener, RunTarget } from '../shared/projectRun.ts';
import { stripAnsi } from '../shared/localUrl.ts';
import { isInside } from './files.ts';

const exec = promisify(execFile);
export type CommandTarget = Exclude<RunTarget, { type: 'url' }>;
export interface PortPlan {
  url: string;
  otherPort?: (port: number) => string;
}

const portFlag = /(?:^|\s)(--port[= ]+|-p[ =]+)(\d+)(?=\s|$)/;
const envPort = /(?:^|\s)(PORT=)(\d+)(?=\s|$)/;
// Only rewrite a single, literal command. Shell chains, expansions and redirects
// still run exactly as configured and can use an explicit preview URL.
const simple = /^[\w./@:= +,-]+$/;
export const packageRun = /^(npm|pnpm|yarn|bun)\s+run\s+([\w:.-]+)(?:\s+(?:--\s+)?(.*))?$/;
const configurableCli = /^(?:[\w./-]+=\S+\s+)*(?:[\w./-]*\/)?(?:vite|next|nuxt|astro|webpack-dev-server|http-server|ng serve)(?:\s|$)/;

export function portPlan(target: CommandTarget, script?: string, defaultPort?: number): PortPlan | undefined {
  const cmd = target.command;
  const wrapper = packageRun.exec(cmd);
  const line = wrapper && script ? script + ' ' + (wrapper[3] ?? '') : cmd;
  const literal = simple.test(line);
  // A terminal can also be a server, but a port on a client (ssh, curl, etc.) is
  // a destination, never a reason to replace its command with a preview.
  if (target.type === 'terminal' && !configurableCli.test(line)
      && !/^(?:PORT=\d+\s+)?(?:node|bun|deno|python[\d.]*|sh)\s+/.test(line)) return;
  const directFlag = simple.test(cmd) && (portFlag.exec(cmd) || envPort.exec(cmd));
  const flag = directFlag || (literal && (portFlag.exec(line) || envPort.exec(line)));
  const url = target.type === 'web' ? target.url : undefined;
  const port = url ? Number(new URL(url).port) : Number(flag ? flag[2] : defaultPort);
  if (!(port > 0 && port <= 65535)) return;
  const address = url ?? `http://${/--host[= ]+127\.0\.0\.1\b/.test(line) ? '127.0.0.1' : 'localhost'}:${port}/`;
  let otherPort: PortPlan['otherPort'];
  if (literal && simple.test(cmd) && !/(?:^|\s)--strictPort(?:\s|=|$)/i.test(line)) {
    if (directFlag) {
      const end = directFlag.index + directFlag[0].length;
      otherPort = n => cmd.slice(0, end - directFlag[2]!.length) + n + cmd.slice(end);
    } else if (configurableCli.test(line)) {
      otherPort = n => cmd + (wrapper?.[1] === 'npm' && !wrapper[3] ? ' --' : '') + ' --port ' + n;
    }
  }
  return { url: address, otherPort };
}

export function bindFailurePort(output: string, plan?: PortPlan) {
  const text = stripAnsi(output);
  const match = /\bport\s+(\d+)\s+is (?:already )?in use\b(?!,?\s+trying)/i.exec(text)
    ?? /\bEADDRINUSE\b[^\n]*:(\d+)\b/i.exec(text);
  const port = Number(match?.[1] ?? (/\bEADDRINUSE\b/.test(text) && plan ? new URL(plan.url).port : 0));
  return port > 0 && port <= 65535 ? port : undefined;
}

export function atPort(url: string, port: number) {
  const address = new URL(url);
  address.port = String(port);
  return address.href;
}

export function availablePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as AddressInfo).port;
      server.close(e => e ? reject(e) : resolve(port));
    });
  });
}

async function listening(host: string, port: number): Promise<boolean> {
  return new Promise(resolve => {
    const socket = net.createConnection({ host, port });
    const finish = (open: boolean) => { socket.destroy(); resolve(open); };
    socket.setTimeout(600, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

async function inspect(executable: string, args: string[]) {
  try { return (await exec(executable, args, { timeout: 1500, maxBuffer: 128 * 1024 })).stdout; }
  catch { return ''; } // An inaccessible process is still a conflict.
}

export async function inspectListener(root: string, url: string): Promise<PortListener | undefined> {
  const address = new URL(url);
  const hosts = address.hostname === 'localhost' ? ['127.0.0.1', '::1'] : [address.hostname];
  const port = Number(address.port);
  const reachable = (await Promise.all(hosts.map(async h => await listening(h, port) ? h : null))).filter(h => h !== null);
  if (!reachable.length) return;
  const unknown: PortListener = { port, sameProject: false };
  const lsof = process.platform === 'darwin' ? '/usr/sbin/lsof' : 'lsof';
  const sockets = await inspect(lsof, ['-nP', '-a', '-iTCP:' + port, '-sTCP:LISTEN', '-Fpcn']);
  // Accept only an unambiguous listener on the actual loopback endpoint.
  const owners = sockets.split(/^p/m).slice(1).filter(record => record.split('\n').some(field =>
    field === 'n*:' + port || reachable.some(h => field === 'n' + (h === '::1' ? '[::1]' : h) + ':' + port)));
  if (owners.length !== 1) return unknown;
  const owner = owners[0]!;
  const pid = Number(owner.split('\n', 1)[0]);
  if (!Number.isSafeInteger(pid) || pid <= 0) return unknown;
  const name = /^c(.+)$/m.exec(owner)?.[1];
  const files = await inspect(lsof, ['-nP', '-a', '-p', String(pid), '-d', 'cwd', '-Ffn']);
  const cwd = /^fcwd\nn(.+)$/m.exec(files)?.[1];
  const belongs = async (file?: string) => !!file && path.isAbsolute(file)
    && await realpath(file).then(p => isInside(root, p), () => false);
  let sameProject = await belongs(cwd);
  if (!sameProject) {
    // Recognize an interpreter executing an absolute project entry point from another cwd.
    // Unrelated arguments may also be paths, so never use a substring match over argv.
    const command = (await inspect('/bin/ps', ['-ww', '-p', String(pid), '-o', 'command='])).trim();
    const entry = /^(?:\S*\/)?(?:node|bun|deno|python[\d.]*)\s+(\/\S+)/.exec(command)?.[1];
    const executable = (await inspect('/bin/ps', ['-p', String(pid), '-o', 'comm='])).trim();
    sameProject = await belongs(entry) || await belongs(executable);
  }
  return { port, pid, name, cwd, sameProject };
}
