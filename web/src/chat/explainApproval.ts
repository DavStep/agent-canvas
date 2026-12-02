// A description of literal operations visible in the request, never a permission check.
// Shell expansions, executable scripts and provider omissions carry unknown effects.
import type { ApprovalInfo } from '../../../shared/approvalInfo.ts';
import type { ChatItem } from '../../../shared/chat.ts';

type Approval = Extract<ChatItem, { kind: 'approval' }>;
type Tool = Extract<ChatItem, { kind: 'tool' }>;
type Risk = 'Low' | 'Review' | 'High';
type Network = 'Yes' | 'No' | 'Unknown';
interface Effect {
  text: string;
  risk: Risk;
  network: Network;
  writes?: string[];
  opaque?: boolean;
  join?: string;
}

function literalPath(file: string, cwd?: string): string | null {
  if (!file || /[~$`*?{}\[\]\\]/.test(file) || (!file.startsWith('/') && !cwd?.startsWith('/'))) return null;
  const parts: string[] = [];
  for (const part of (file.startsWith('/') ? file : cwd + '/' + file).split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return '/' + parts.join('/');
}

// Accept simple quoted words, redirects and pipelines. All other shell grammar stays opaque.
function tokens(input: string): { op?: string; word?: string }[] | null {
  const pattern = /[ \t]+|(&&|\|\||\||;|\n|\d*>&\d+|\d*>>?)|((?:'[^']*'|"[^"$`\\]*"|[^\s'";|&<>$`(){}\\*?!#])+)/gy;
  const result = [];
  let i = 0;
  while (i < input.length) {
    const m = pattern.exec(input);
    if (!m) return null;
    i = pattern.lastIndex;
    if (m[1]) result.push({ op: m[1] });
    if (m[2]) result.push({ word: m[2].replace(/'([^']*)'|"([^"]*)"/g, (_m, a, b) => a ?? b) });
  }
  return result;
}

const basename = (s: string) => s.slice(s.lastIndexOf('/') + 1);
const opaque = (text = ''): Effect => ({ text, risk: 'Review', network: 'Unknown', opaque: true });
const high = (text: string, writes?: string[]): Effect => ({ ...opaque(text), risk: 'High', writes });

function operation(words: string[], info: Pick<ApprovalInfo, 'scripts'>): Effect {
  const [exe, ...args] = words;
  const name = basename(exe ?? '');
  const operands = args.filter((a) => !a.startsWith('-'));
  const target = operands.join(', ');
  const read = (text: string): Effect => ({ text, risk: 'Low', network: 'No' });
  switch (name) {
    case 'sudo':
      return high('Run a command with elevated privileges');
    case 'rm':
    case 'rmdir':
    case 'unlink':
      return high('Delete ' + (target || 'the specified paths'), operands);
    case 'kill':
    case 'killall':
    case 'pkill':
      return high('Send a signal to ' + (target || 'the specified processes'));
    case 'launchctl':
      return high('Use launchctl to manage a system or user service' + (args[0] ? ' (' + args[0] + ')' : ''));
    case 'brew':
    case 'pip':
    case 'pip3':
    case 'yarn':
    case 'pnpm':
      if (args.some((a) => ['install', 'uninstall', 'add', 'remove', 'publish'].includes(a)))
        return high('Run ' + name + ' ' + args.join(' '));
      return opaque();
    case 'mv':
      if (operands.length < 2 || args.some((arg) => arg.startsWith('-') && arg !== '--'))
        return opaque('Move the specified paths');
      return {
        text: 'Move ' + operands.slice(0, -1).join(', ') + ' to ' + operands.at(-1),
        risk: 'Review',
        network: 'No',
        writes: operands,
      };
    case 'open':
      return {
        ...opaque('Open ' + (target || 'the specified item') + ' with macOS'),
        network: operands.some((a) => /^https?:/.test(a)) ? 'Yes' : 'Unknown',
      };
    case 'osascript':
      return opaque('Run a macOS automation script');
    case 'curl':
    case 'wget': {
      const url = args.find((a) => /^https?:\/\//i.test(a));
      const output = args.findIndex((a) => a === '-o' || a === '--output' || (a === '-O' && name === 'wget'));
      return {
        ...opaque('Send a request' + (url ? ' to ' + url : ' using ' + name)),
        network: url ? 'Yes' : 'Unknown',
        writes: output >= 0 ? args.slice(output + 1, output + 2) : [],
      };
    }
    case 'ssh':
    case 'scp':
    case 'rsync':
      return {
        ...opaque('Run ' + name + ' ' + args.join(' ')),
        network: name === 'ssh' || operands.some((a) => /[^/]:/.test(a)) ? 'Yes' : 'Unknown',
      };
    case 'tee':
      return {
        text: 'Write a copy of the input to ' + (target || 'standard output'),
        risk: 'Low',
        network: 'No',
        writes: operands,
      };
    case 'git': {
      const verb = args[0];
      if (verb === 'push')
        return {
          ...high('Push Git references to ' + (operands[1] ?? 'the configured remote')),
          network: args.some((x) => /^(https?:|ssh:|git@)/.test(x)) ? 'Yes' : 'Unknown',
        };
      if (verb === 'rm') return high('Remove the specified paths from Git', operands.slice(1));
      if (
        verb === 'clean' ||
        (verb === 'reset' && args.includes('--hard')) ||
        (verb === 'branch' && args.some((x) => x === '-D' || x === '-d'))
      )
        return high('Run the destructive Git operation ' + args.join(' '));
      if (verb === 'status' && args.slice(1).every((a) => ['--short', '-s', '--branch', '-b', '--porcelain'].includes(a)))
        return read('Show the Git working tree status');
      if (['log', 'diff', 'show', 'rev-parse', 'branch'].includes(verb ?? '') && args.length === 1)
        return read(
          'Inspect Git ' +
            {
              log: 'history',
              diff: 'changes',
              show: 'commit details',
              'rev-parse': 'revision information',
              branch: 'branches',
            }[verb!]
        );
      if (['fetch', 'pull', 'clone', 'ls-remote'].includes(verb ?? ''))
        return {
          ...opaque('Run git ' + verb + ' against the remote repository'),
          network: args.some((x) => /^(https?:|ssh:|git@)/.test(x)) ? 'Yes' : 'Unknown',
        };
      // Global options may precede the verb.
      if (args.includes('push')) return high('Run a Git push');
      if (args.includes('rm') || args.includes('clean') || args.includes('--hard')) return high('Run git ' + args.join(' '));
      return opaque('Run git ' + args.join(' '));
    }
    case 'npm': {
      const verb = args[0];
      if (
        ['install', 'i', 'ci', 'uninstall', 'add', 'update', 'publish', 'exec'].includes(verb ?? '') ||
        args.some((a) => ['install', 'ci', 'publish'].includes(a))
      )
        return high('Run npm ' + (verb ?? '') + ' for the package');
      const script = verb === 'run' || verb === 'run-script' ? args[1] : verb;
      if (!script || !['run', 'run-script', 'test', 'start', 'stop', 'restart'].includes(verb ?? ''))
        return opaque('Run npm ' + args.join(' '));
      const definition = info.scripts?.[script];
      const text = script === 'test' ? 'Run the tests with npm test' : 'Run the npm script “' + script + '”';
      if (typeof definition !== 'string' || !definition) return opaque(text + ' (package.json definition unavailable)');
      const bodies = ['pre' + script, script, 'post' + script]
        .filter((k) => Object.hasOwn(info.scripts!, k))
        .map((k) => info.scripts![k]!);
      const effects = bodies.flatMap((body) => shellEffects(body, {}, false));
      const tests = bodies.every((body) => /^(?:vitest(?: run)?|jest|node --test)(?: [\w./-]+)*$/.test(body));
      return {
        ...opaque(text + ' (' + bodies.join(' → ') + ')'),
        risk: effects.some((e) => e.risk === 'High') ? 'High' : tests ? 'Low' : 'Review',
        network: effects.some((e) => e.network === 'Yes') ? 'Yes' : 'Unknown',
        writes: effects.flatMap((e) => e.writes ?? []),
      };
    }
    case 'npx':
      return high('Run the package executable ' + (operands[0] || 'selected by npx') + ', downloading it if needed');
    case 'node': {
      if (args[0] === '--test') return { ...opaque('Run the tests with Node.js'), risk: 'Low' };
      const file = args.find((a) => /\.(?:[cm]?js|ts)$/.test(a) && !a.startsWith('-'));
      return opaque(file ? 'Run ' + file + ' with Node.js' : 'Run JavaScript with Node.js');
    }
    case 'cat':
      return read(target ? 'Read ' + target : 'Read standard input');
    case 'ls':
      return read('List ' + (target || 'the working folder'));
    case 'pwd':
      return read('Show the current folder');
    case 'jest':
    case 'vitest':
      return { ...opaque('Run the tests with ' + name), risk: 'Low' };
    case 'head':
    case 'tail':
    case 'wc':
      return read('Inspect ' + (target || 'standard input') + ' with ' + name);
    default:
      return opaque();
  }
}

function shellEffects(source: string, info: Pick<ApprovalInfo, 'scripts'>, heredoc = true): Effect[] {
  // A quoted delimiter disables interpolation. Treat all bytes up to that delimiter as data.
  const doc = heredoc && /^cat\s*>\s*([^\s'"`$;&|<>]+)\s*<<\s*'([\w-]+)'\s*\n/.exec(source);
  if (doc) {
    const end = new RegExp('^' + doc[2] + '$', 'm').exec(source.slice(doc[0].length));
    if (end) {
      const rest = source.slice(doc[0].length + end.index + end[0].length).trim();
      return [
        { text: 'Write the supplied file to ' + doc[1], risk: 'Review', network: 'No', writes: [doc[1]!] },
        ...(rest ? shellEffects(rest, {}, false) : []),
      ];
    }
  }
  const parts = tokens(source.trim());
  if (!parts)
    return [
      /(?:^|[;&|\s(])(?:sudo|rm|kill|launchctl|git\s+push|npm\s+(?:install|ci))(?:\s|$)/.test(source) ? high('') : opaque(),
    ];
  let words: string[] = [];
  let redirects: { path: string; append: boolean }[] = [];
  let join = ', then ';
  const effects: Effect[] = [];
  function flush() {
    if (!words.length && !redirects.length) return;
    const action = operation(words, effects.length ? {} : info);
    action.join = join;
    if (join === ' | ') {
      action.join = ', piping the output to ';
      action.text = words.join(' ');
    }
    effects.push(action);
    for (const r of redirects)
      effects.push({
        text: (r.append ? 'Append output to ' : 'Write output to ') + r.path,
        risk: 'Low',
        network: 'No',
        writes: [r.path],
        join: ' and ',
      });
    words = [];
    redirects = [];
  }
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    if (part.word !== undefined) words.push(part.word);
    else if (/^\d*>>?$/.test(part.op!)) {
      const file = parts[++i]?.word;
      if (!file) return [...effects, opaque()];
      redirects.push({ path: file, append: part.op!.endsWith('>>') });
    } else if (!part.op!.includes('>&')) {
      flush();
      join =
        part.op === '|'
          ? ' | '
          : part.op === '||'
            ? ', or on failure, '
            : part.op === '&&'
              ? ', then on success, '
              : ', then ';
    }
  }
  flush();
  return effects.length ? effects : [opaque()];
}

export interface ApprovalOrigin {
  id: string;
  chat: string;
  workspace?: string;
  task?: { title: string; id: string };
}

export function explainApproval(item: Approval, tool: Tool | null, workspaceRoot?: string) {
  const info = item.info;
  const kind =
    info?.kind ?? (tool?.name === 'ExitPlanMode' ? 'plan' : tool?.tool === 'web' ? 'network' : (tool?.tool ?? 'other'));
  const command = info ? info.command : kind === 'command' ? tool?.target : undefined;
  const cwd = info?.cwd;
  const target = info?.target || tool?.target;
  // Older approvals carried the reason after the matching command. Only remove an exact prefix.
  const legacyReason =
    !info && command && item.detail.startsWith(command + '\n\n') ? item.detail.slice(command.length + 2) : undefined;
  const reason = info?.reason?.trim() || legacyReason?.trim();
  let effects: Effect[];
  if (kind === 'stdin') effects = [opaque('Send input to the running command')];
  else if (command) effects = shellEffects(info?.shell ?? command, info ?? {});
  else if (kind === 'edit') {
    const diffs = tool?.diffs ?? [];
    const writes = info?.writes?.length
      ? info.writes
      : diffs.length
        ? diffs.flatMap((d) => (d.movedTo ? [d.path, d.movedTo] : [d.path]))
        : target
          ? [target]
          : [];
    const deletes = info?.name === 'delete' || diffs.some((d) => d.deleted);
    const action =
      info?.name === 'delete'
        ? 'Delete '
        : diffs.some((d) => d.deleted)
          ? 'Apply file changes including deletion to '
          : 'Change ';
    effects = [
      {
        text: action + (writes.join(', ') || 'the requested files'),
        risk: deletes ? 'High' : 'Review',
        network: 'No',
        writes,
        opaque: !writes.length,
      },
    ];
  } else if (kind === 'read' || kind === 'search')
    effects = [{ text: 'Read or inspect ' + (target || 'the requested files'), risk: 'Low', network: 'No' }];
  else if (kind === 'plan') effects = [opaque('Approve the proposed plan so the agent can proceed')];
  else if (kind === 'mcp') {
    const name = info?.name ?? tool?.name;
    const match = /^mcp__([^_].*?)__(.+)$/.exec(name ?? '');
    effects = [
      opaque(
        match
          ? 'Call ' + match[2]!.replace(/_/g, ' ') + ' on ' + match[1]
          : 'Call the MCP tool ' + (name || 'requested by the agent')
      ),
    ];
  } else if (kind === 'network') {
    const text =
      info?.name === 'WebSearch'
        ? 'Search the web for ' + (target || 'the supplied query')
        : 'Allow a network request' + (info?.host || target ? ' to ' + (info?.host || target) : '');
    effects = [{ ...opaque(text), network: 'Yes' }];
  } else effects = [opaque(kind === 'command' && !command ? reason || 'Run a command the provider did not supply' : '')];
  const paths = effects.flatMap((e) => e.writes ?? []);
  const changedDirectory = command && /(?:^|[;&|\n])\s*(?:cd|pushd|popd)\s/.test(info?.shell ?? command);
  const resolved = paths.map((p) => literalPath(p, changedDirectory ? undefined : cwd));
  const workspace = workspaceRoot && literalPath(workspaceRoot);
  const outside = [
    ...new Set(
      resolved.filter(
        (p): p is string => !!p && !!workspace && p !== workspace && !p.startsWith(workspace === '/' ? '/' : workspace + '/')
      )
    ),
  ];
  const uncertain = effects.some((e) => e.opaque) || resolved.some((p) => !p) || (!!paths.length && !workspace);
  const accessesNetwork = kind === 'network' || !!info?.host || effects.some(e => e.network === 'Yes');
  const network: Network = accessesNetwork ? 'Yes' : effects.some(e => e.network === 'Unknown') ? 'Unknown' : 'No';
  const review = accessesNetwork || !!info?.grantRoot || outside.length > 0 || resolved.some(p => !p)
    || (!workspace && paths.length > 0) || effects.some(e => e.risk === 'Review');
  const risk: Risk = effects.some(e => e.risk === 'High') ? 'High' : review ? 'Review' : 'Low';
  const clauses = effects.map((effect, i) => {
    let text = effect.text || (effects.length === 1 && reason) || 'Run a command whose effects are unknown';
    if (text.length > 220) text = text.slice(0, 217) + '…';
    if (i === 0) return text;
    const previousFile = effects[i - 1]?.writes?.[0];
    if (previousFile && text === `Run ${previousFile} with Node.js`) text = 'Run it with Node.js';
    return (effect.join ?? ', then ') + text.charAt(0).toLowerCase() + text.slice(1);
  });
  const described = clauses.join('');
  const summary =
    info?.action ||
    (kind === 'other' && !effects[0]?.text ? reason || item.title : described + (/[.!?…]$/.test(described) ? '' : '.'));
  return { kind, command, cwd, reason, risk, summary, network, outside, uncertain, target };
}
