// What a chat's items say about the session's artifacts, read from what happened rather than
// asked of the session: its plan (plan mode's output, a message that lays a plan out, or its
// to-dos), its to-do list as it stands, every edit with its diff, the screenshots and recordings
// its tools returned or named, the checks it ran (tests, typecheck, build) with how each ended,
// and the version its answer says it installed. Pure: the store (store.ts) decides which of the
// named files exist and keeps copies.
import type { ChatItem, ChatState } from '../../shared/chat.ts';
import { mediaKind, mediaLink, mediaLinkPattern } from '../../shared/chatMedia.ts';
import type { CheckItem, PlanArtifact, TaskItem, TaskList } from '../../shared/artifacts.ts';
import { answerClues } from '../adapter/look.ts';

type Tool = Extract<ChatItem, { kind: 'tool' }>;
type Assistant = Extract<ChatItem, { kind: 'assistant' }>;

export interface CapturedEdit { id: string; at: number; path: string; unified: string; added: number; removed: number }
/** An image or video a tool returned or a reply showed: a path on disk, or its bytes as a data URL. */
export interface CapturedMedia { sourceSlot?: number; itemId: string; src: string; kind: 'image' | 'video'; label?: string; at: number }

export interface Captured {
  plan: PlanArtifact | null;
  tasks: TaskList | null;
  edits: CapturedEdit[];
  media: CapturedMedia[];
  /** Files and folders named in commands and in answers, where evidence may have been saved. */
  paths: string[];
  pathItems: Map<string, string | null>;
  savedFiles: Map<string, string>;
  checkRuns: (CheckItem & { itemId: string })[];
  checks: CheckItem[];
  version: string | null;
  /** The last complete answer: an end-of-task summary when no walkthrough.json gives one. */
  answer: { text: string; at: number } | null;
}

const finalAnswers = (items: readonly ChatItem[]): Assistant[] =>
  items.filter((i): i is Assistant => i.kind === 'assistant' && !i.streaming && !i.commentary && i.text.trim() !== '');

// ── Plan ────────────────────────────────────────────────────────────────────────────────────

const PLAN_HEAD = /^(?:#{1,4}\s*)?(?:\*\*)?(?:(?:here(?:'s| is)|this is) (?:the|my|a) (?:implementation |proposed |revised )?plan\b|(?:implementation |proposed |revised |the |my )?plan\b\s*(?:\*\*)?\s*(?::|$|\bfor\b|\bto\b)|approach\s*(?:\*\*)?\s*:?$)/i;
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+\S/;

/** A message that lays a plan out: one of its first lines says so, and it lists steps. */
export function planFromText(text: string): { title: string; markdown: string } | null {
  const lines = text.split('\n');
  const filled = lines.map((l, n) => ({ l: l.trim(), n })).filter((x) => x.l !== '');
  const head = filled.slice(0, 3).find((x) => PLAN_HEAD.test(x.l));
  if (!head) return null;
  if (lines.filter((l) => LIST_ITEM.test(l)).length < 2) return null;
  const heading = /^#{1,4}\s+(.*)$/.exec(head.l)?.[1];
  const title = (heading ?? 'Plan').replace(/\*\*/g, '').replace(/[:\s]+$/, '').trim() || 'Plan';
  return { title: title.length > 120 ? `${title.slice(0, 119)}…` : title, markdown: text.trim() };
}

// ── Tasks ───────────────────────────────────────────────────────────────────────────────────

const MARK: Record<string, TaskItem['status']> = { '✓': 'done', '▸': 'active', '○': 'pending' };

/** TodoWrite's list from its tool row's text (engines/claude/map.ts: ✓ done, ▸ in progress, ○ to do). */
export function tasksFromTodoText(text: string): TaskItem[] {
  return text.split('\n').flatMap((line) => {
    const m = /^([✓▸○])\s+(.+)$/u.exec(line.trim());
    return m ? [{ label: m[2]!.trim(), status: MARK[m[1]!]! }] : [];
  });
}

const TASK_STATUS: Record<string, TaskItem['status']> = { completed: 'done', in_progress: 'active', pending: 'pending' };

/** Claude's task tools (TaskCreate, TaskUpdate), replayed in order: map.ts gives a created task's
    subject as its target and an update as "#<id> → <status>". */
function tasksFromTaskTools(tools: readonly Tool[]): TaskList | null {
  const tasks = new Map<string, TaskItem>();
  let at = 0;
  let n = 0;
  for (const t of tools) {
    if (t.status === 'failed' || t.status === 'denied') continue;
    if (t.name === 'TaskCreate') {
      n++;
      const id = /#(\d+)/.exec(t.output ?? '')?.[1] ?? String(n);
      if (t.target.trim() !== '') { tasks.set(id, { label: t.target.trim(), status: 'pending' }); at = t.at; }
    } else if (t.name === 'TaskUpdate') {
      const m = /^#(\S+)(?:\s+→\s+(\w+))?(?:\s+·\s+(.+))?$/.exec(t.target.trim());
      const task = m ? tasks.get(m[1]!) : undefined;
      if (!m || !task) continue;
      if (m[2] === 'deleted') tasks.delete(m[1]!);
      else tasks.set(m[1]!, { label: m[3]?.trim() || task.label, status: (m[2] && TASK_STATUS[m[2]]) || task.status });
      at = t.at;
    }
  }
  return tasks.size > 0 ? { items: [...tasks.values()], at } : null;
}

const PLAN_STATUS: Record<string, TaskItem['status']> = { completed: 'done', inProgress: 'active', pending: 'pending' };

function tasksOf(state: Pick<ChatState, 'items' | 'plan'>, tools: readonly Tool[]): TaskList | null {
  // Codex and ACP report the run's plan as it goes (turn/plan/updated, plan entries).
  const live = (state.plan ?? []).filter((p) => p.step.trim() !== '');
  if (live.length > 0) {
    return { items: live.map((p) => ({ label: p.step.trim(), status: PLAN_STATUS[p.status] ?? 'pending' })), at: state.items.at(-1)?.at ?? 0 };
  }
  const todo = tools.findLast((t) => t.name === 'TodoWrite' && t.output !== null && t.status !== 'failed' && t.status !== 'denied');
  const fromTodo = todo ? tasksFromTodoText(todo.output ?? '') : [];
  const fromTasks = tasksFromTaskTools(tools);
  if (fromTodo.length > 0 && (!fromTasks || todo!.at >= fromTasks.at)) return { items: fromTodo, at: todo!.at };
  return fromTasks;
}

// ── Checks ──────────────────────────────────────────────────────────────────────────────────

const CHECK = /(?:^|[\s;&|(])(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|typecheck|type-check|lint|build|check|e2e|test:[\w:-]+|lint:[\w:-]+|build:[\w:-]+)|npx\s+(?:vitest|jest|playwright|tsc|eslint)|vitest|jest|playwright\s+test|tsc|eslint|pytest|cargo\s+(?:test|check|clippy|build)|go\s+(?:test|vet|build)|swift\s+(?:test|build)|make\s+(?:test|check|lint))(?=$|[\s;&|)])/i;
const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;
const MAX_CHECKS = 12;

/** A command that checks the work (tests, types, lint, a build). */
export const isCheckCommand = (command: string): boolean => CHECK.test(command);

/** A check's name: the command's first line, without the folder change or the pipes around it. */
export function checkLabel(command: string): string {
  const first = command.split('\n').map((l) => l.trim()).find((l) => l !== '') ?? command;
  const part = first.split(/\s*(?:&&|;)\s*/).find((p) => CHECK.test(p)) ?? first;
  const label = part.replace(/\s*(?:2>&1)?\s*\|.*$/, '').replace(/\s+2>&1$/, '').trim();
  return label.length > 80 ? `${label.slice(0, 79)}…` : label;
}

/** How many passed and failed, from a test runner's own summary (vitest, jest, playwright, pytest). */
export function testSummary(output: string): string | null {
  const text = output.replace(ANSI, '');
  const lines = text.split('\n').map((l) => l.trim());
  // The last summary line wins: a runner prints it at the end.
  const line = lines.findLast((l) => /\b\d+\s+(?:tests?\s+)?(?:passed|failed)\b/i.test(l) && l.length < 200 && !/^[✓✗×✘]/u.test(l) || /^Tests:?\s/i.test(l));
  if (!line) return null;
  const count = (word: string): number | null => {
    const m = new RegExp(`(\\d+)\\s+(?:tests?\\s+)?${word}\\b`, 'i').exec(line);
    return m ? Number(m[1]) : null;
  };
  const passed = count('passed');
  const failed = count('failed');
  const skipped = count('skipped');
  const parts = [failed ? `${failed} failed` : '', passed !== null ? `${passed} passed` : '', skipped ? `${skipped} skipped` : ''].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : null;
}

function checksOf(tools: readonly Tool[]) {
  const runs: Captured['checkRuns'] = [];
  for (const t of tools) {
    if (t.tool !== 'command' || !isCheckCommand(t.target)) continue;
    if (t.status !== 'done' && t.status !== 'failed') continue;
    const label = checkLabel(t.target);
    const summary = testSummary(t.output ?? '');
    const failed = t.status === 'failed' || (t.exitCode !== null && t.exitCode !== 0) || (summary !== null && /\d+ failed/.test(summary));
    runs.push({ itemId: t.id, label, status: failed ? 'fail' : 'pass', ...(summary ? { detail: summary } : t.exitCode !== null && t.exitCode !== 0 ? { detail: `exit code ${t.exitCode}` } : {}) });
  }
  return runs;
}

// ── Evidence ────────────────────────────────────────────────────────────────────────────────

const PATH = /(?:^|[\s`'"(<[=])((?:~|\/)[^\s`'"()<>[\]|;&]+)/g;
const tidy = (p: string): string => p.replace(/[.,;:!?]+$/, '');

/** Absolute and home-relative paths in a command: where a screenshot or a recording may have gone. */
export function commandPaths(command: string): string[] {
  return [...command.matchAll(PATH)].map((m) => tidy(m[1]!)).filter((p) => p.length > 1 && p !== '~');
}

/** The version an answer says it installed or released: "installed 0.2.31", "Agent canvas 0.2.31 is running". */
export function versionIn(answer: string): string | null {
  const m = /\b(?:installed|installs?|running|released?|release|version|updated to|now on)\b[^.\n]{0,40}?\bv?(\d+\.\d+\.\d+(?:-[\w.]+)?)\b/i.exec(answer);
  return m ? m[1]! : null;
}

const MAX_PATHS = 200;

/** Everything a chat's items say about its artifacts. */
export function captureChat(state: Pick<ChatState, 'items' | 'plan'>): Captured {
  const items = state.items;
  const tools = items.filter((i): i is Tool => i.kind === 'tool');
  const answers = finalAnswers(items);
  const tasks = tasksOf(state, tools);

  // The plan: plan mode's own output first, then the latest message that lays one out, then the to-dos.
  let plan: PlanArtifact | null = null;
  const planTool = tools.findLast((t) => t.name === 'ExitPlanMode' && (t.output ?? '').trim() !== '');
  if (planTool) plan = { title: planTool.target || 'Plan', markdown: planTool.output!.trim(), at: planTool.at, source: 'plan-mode' };
  if (!plan) {
    for (let i = answers.length - 1; i >= 0 && !plan; i--) {
      const found = planFromText(answers[i]!.text);
      if (found) plan = { ...found, at: answers[i]!.at, source: 'message' };
    }
  }
  if (!plan && tasks) {
    plan = { title: 'Plan', markdown: tasks.items.map((t, n) => `${n + 1}. ${t.label}`).join('\n'), at: tasks.at, source: 'todos' };
  }

  const edits: CapturedEdit[] = [];
  const media: CapturedMedia[] = [];
  const pathItems = new Map<string, string | null>();
  const savedFiles = new Map<string, string>();
  const turns = new Map<string, string>();
  let turn = '';
  for (const i of items) {
    if (!turn || (i.kind === 'user' && !/^\[Request interrupted by user/.test(i.text))) turn = i.id;
    turns.set(i.id, turn);
  }
  const note = (p: string, id: string) => {
    const old = pathItems.get(p);
    if (old === undefined) pathItems.set(p, id);
    else if (old && turns.get(old) !== turns.get(id)) pathItems.set(p, null);
  };
  for (const t of tools) {
    if (t.status !== 'done') continue;
    t.diffs.forEach((d, n) => {
      if (d.path !== '' && (d.unified !== '' || d.added + d.removed > 0)) edits.push({ id: `${t.id}:${n}`, at: t.at, path: d.path, unified: d.unified, added: d.added, removed: d.removed });
    });
    for (const [sourceSlot, m] of (t.media ?? []).entries()) media.push({ itemId: t.id, sourceSlot, src: m.src, kind: m.kind, ...(m.label ? { label: m.label } : {}), at: t.at });
    if (t.tool === 'command') commandPaths(t.target).forEach(p => note(p, t.id));
    // A file a tool read or wrote that is an image or a video (a screenshot it took, then looked at).
    else if ((t.tool === 'read' || t.tool === 'edit') && mediaKind(t.target) !== null) note(t.target, t.id);
    // The browser returns the file it actually saved, including paths with spaces.
    if (t.output && /browser_(?:screenshot|record)/.test(t.name)) {
      const file = /Saved the (?:screenshot|recording) to ([^\n]+?)(?:\.?(?:\n|$))/.exec(t.output)?.[1];
      if (file) savedFiles.set(file, t.id);
    }
  }
  for (const a of answers) {
    let slot = 0;
    for (const m of a.text.matchAll(mediaLinkPattern)) {
      const link = mediaLink(m[2]!, m[1]!);
      if (link) media.push({ itemId: a.id, sourceSlot: slot++, src: link.src, kind: link.kind, ...(link.label ? { label: link.label } : {}), at: a.at });
    }
    answerClues(a.text).paths.forEach(p => note(p, a.id));
  }
  const paths = [...pathItems.keys()].slice(-MAX_PATHS);
  for (const m of media) if (!m.src.startsWith('data:')) note(m.src, m.itemId);

  const last = answers.at(-1) ?? null;
  const checkRuns = checksOf(tools);
  const latest = new Map<string, CheckItem>();
  for (const { itemId, ...check } of checkRuns) {
    latest.delete(check.label);
    latest.set(check.label, check);
  }
  return {
    plan, tasks, edits, media,
    paths, pathItems, savedFiles, checkRuns,
    checks: [...latest.values()].slice(-MAX_CHECKS),
    version: last ? versionIn(last.text) : null,
    answer: last ? { text: last.text, at: last.at } : null,
  };
}
