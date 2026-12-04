// Reusable workflows (docs/workflows.md): a named pipeline of steps, kept as a markdown file. A
// step is a prompt template and the settings of the session it starts (provider, model, effort,
// safety level), what it waits for, and what counts as done; a step can wait for the owner's look
// before the steps after it start. Running one queues each step as an ordinary planned session
// with `after` links (shared/runs.ts): the queue is the only scheduler.
//
// A template is data: prompts and a fixed set of settings, never code. The parser reads only the
// keys below and the validator refuses anything a session started by hand could not do (Turbo,
// the install overrides AGENTS.md forbids). Pure, so the page, main and the tests share it.
//
//   ---
//   name: "Fix a bug"
//   description: "Reproduce it, fix it with a test, then review the change."
//   ---
//
//   ## Reproduce
//   id: reproduce
//   provider: claude
//   effort: medium
//   safety: auto
//   done: "A failing test, or exact steps that show the bug."
//
//   Reproduce this bug: {{task}}
//
//   ## Fix
//   after: reproduce
//   review: true
//   …
import type { RunBy } from './runs.ts';

export const MAX_STEPS = 12;
export const MAX_NAME = 80;
export const MAX_DESCRIPTION = 300;
export const MAX_STEP_TITLE = 80;
export const MAX_STEP_PROMPT = 20_000;
export const MAX_DONE = 600;
export const MAX_NOTES = 4000;
export const MAX_TASK = 20_000;
/** A workflow file is read only when it is at most this big. */
export const MAX_WORKFLOW_BYTES = 128 * 1024;

export type StepSafety = 'strict' | 'auto';

export interface WorkflowStep {
  /** Lowercase words joined by hyphens, unique in its workflow; `{{steps.<id>.answer}}` names it. */
  id: string;
  title: string;
  /** The prompt template: `{{task}}`, `{{previous}}`, `{{steps.<id>.answer}}` and the rest (PLACEHOLDERS). */
  prompt: string;
  /** claude, codex, or an ACP agent as acp:<id>. */
  provider: string;
  /** null: the provider's default. */
  model: string | null;
  effort: string | null;
  /** Strict or Auto. Turbo is never part of a workflow: only the owner's click turns it on. */
  safety: StepSafety;
  /** The steps it waits for, each one defined above it; [] starts with the run. */
  after: string[];
  /** The owner looks at its answer before the steps after it start. */
  review: boolean;
  /** What counts as done, told to the session; it answers "Step result: done" or "failed: …". */
  done: string;
}

/** A workflow as the editor and the file hold it (the file name is its id). */
export interface WorkflowDraft {
  name: string;
  description: string;
  /** Free text above the first step, kept as written. */
  notes?: string;
  steps: WorkflowStep[];
}

export interface Workflow extends WorkflowDraft { id: string }

/** Where a workflow comes from: shipped with the app, the project's own file, or the project's
    edited copy of a shipped one (which then wins). */
export type WorkflowSource = 'builtin' | 'project' | 'override';

/** One thing wrong with a template, in words for the editor; `step` is the step's index. */
export interface WorkflowProblem { step?: number; field?: string; message: string }

export interface WorkflowView extends Workflow {
  source: WorkflowSource;
  /** The file it is read from, when it is one. */
  file: string | null;
}

/** A file in the project's folder that could not be used, and why. */
export interface WorkflowRefusal { file: string; problems: WorkflowProblem[] }

export interface WorkflowProjectView {
  folder: string;
  /** Where the project's workflows are kept: in the repository, or in the app's data folder. */
  kind: 'repo' | 'app';
  dir: string;
  workflows: WorkflowView[];
  refused: WorkflowRefusal[];
}

// ── Runs ─────────────────────────────────────────────────────────────────────────────────────

export type StepState =
  | 'waiting' | 'queued' | 'starting' | 'working' | 'needs_you' | 'review'
  | 'done' | 'failed' | 'interrupted' | 'blocked' | 'skipped' | 'stopped';

export type StepAction = 'retry' | 'skip' | 'approve';

export interface WorkflowStepView {
  queueId?: string;
  id: string;
  title: string;
  index: number;
  state: StepState;
  /** One line: "Waiting for Implement", "Failed: 2 tests fail", "Waiting for your look". */
  reason: string;
  /** The card it is drawn as: its planned card (`plan:<run id>`) or its session. */
  node: string | null;
  sessionId?: string;
  review: boolean;
  after: string[];
  provider: string;
  safety: StepSafety;
  /** What the owner can do with it now. */
  actions: StepAction[];
}

export type WorkflowRunStatus = 'running' | 'review' | 'blocked' | 'done' | 'stopped';

export interface WorkflowRunView {
  operation?: import('./operations.ts').OperationRef;
  id: string;
  workflowId: string;
  name: string;
  folder: string;
  /** At most 300 characters. */
  task: string;
  by: RunBy;
  createdAt: number;
  status: WorkflowRunStatus;
  reason: string;
  steps: WorkflowStepView[];
}

export interface WorkflowState { runs: WorkflowRunView[] }

export type WorkflowRunOp =
  | { op: 'approve'; run: string; step: string }
  | { op: 'retry'; run: string; step: string }
  | { op: 'skip'; run: string; step: string }
  | { op: 'stop'; run: string }
  /** Takes a finished or stopped run off the board. */
  | { op: 'dismiss'; run: string };

/** Settings → Workflows' requests (server/workflows/api.ts checks each). */
export type WorkflowRequest =
  | { op: 'projects' }
  | { op: 'list'; folder: string }
  | { op: 'validate'; workflow: WorkflowDraft }
  /** `id`: the workflow saved over (a shipped one is saved as the project's copy); null: a new file. */
  | { op: 'save'; folder: string; id: string | null; workflow: WorkflowDraft }
  /** A project file, or the project's copy of a shipped one (which then comes back as shipped). */
  | { op: 'delete'; folder: string; id: string }
  | { op: 'start'; folder: string; id: string; task: string; safety?: StepSafety }
  | WorkflowRunOp;

export type WorkflowReply =
  | { op: 'projects'; projects: { folder: string; name: string; count: number }[] }
  | { op: 'list'; project: WorkflowProjectView }
  | { op: 'validate'; problems: WorkflowProblem[] }
  | { op: 'save'; workflow: WorkflowView }
  | { op: 'delete' }
  | { op: 'start'; run: WorkflowRunView }
  | { op: 'run'; run: WorkflowRunView | null };

// ── The file ─────────────────────────────────────────────────────────────────────────────────

export const STEP_KEYS = ['id', 'provider', 'model', 'effort', 'safety', 'after', 'review', 'done'] as const;
type StepKey = typeof STEP_KEYS[number];
const isStepKey = (k: string): k is StepKey => (STEP_KEYS as readonly string[]).includes(k);
const WORKFLOW_KEYS = ['name', 'description'];

export const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MODEL = /^[A-Za-z0-9._:/[\]@+-]{1,100}$/;
const PROVIDER = /^(?:claude|codex|acp:[A-Za-z0-9._-]{1,80})$/;

/** Lowercase words joined by hyphens, at most 40 characters. */
export function slug(text: string, fallback = 'step'): string {
  const s = text.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  return s === '' ? fallback : s;
}

function unquote(raw: string): string {
  const v = raw.trim();
  if (v.startsWith('"')) { try { return String(JSON.parse(v)); } catch { return v.slice(1, -1); } }
  if (v.startsWith("'") && v.endsWith("'") && v.length >= 2) return v.slice(1, -1).replace(/''/g, "'");
  return v;
}

function listOf(raw: string): string[] {
  const v = raw.trim();
  if (v === '' || /^(?:none|\[\s*\])$/i.test(v)) return [];
  const inner = v.startsWith('[') ? v.slice(1, v.endsWith(']') ? -1 : undefined) : v;
  return inner.split(',').map(unquote).map((s) => s.trim()).filter((s) => s !== '');
}

const yes = (raw: string): boolean => /^(?:true|yes|on)$/i.test(unquote(raw));

/** What a file says, read leniently; validateWorkflow then says what is wrong with it. */
export function parseWorkflowText(text: string): { draft: WorkflowDraft; problems: WorkflowProblem[] } {
  const problems: WorkflowProblem[] = [];
  const m = /^﻿?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/.exec(text);
  if (!m) {
    return { draft: { name: '', description: '', steps: [] }, problems: [{ message: 'It has no front matter: a --- block with a name.' }] };
  }
  const head = new Map<string, string>();
  for (const line of m[1]!.split(/\r?\n/)) {
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    const kv = /^([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.*)$/.exec(line);
    if (!kv) { problems.push({ message: `The front matter line “${line.trim().slice(0, 60)}” is not “key: value”.` }); continue; }
    const key = kv[1]!.toLowerCase();
    if (!WORKFLOW_KEYS.includes(key)) { problems.push({ field: key, message: `“${key}” is not a workflow setting (name, description).` }); continue; }
    head.set(key, kv[2]!);
  }

  const steps: WorkflowStep[] = [];
  const notes: string[] = [];
  let current: { title: string; lines: string[] } | null = null;
  const sections: { title: string; lines: string[] }[] = [];
  let fence: string | null = null;
  for (const line of m[2]!.split(/\r?\n/)) {
    const f = /^\s*(```+|~~~+)/.exec(line);
    if (f) fence = fence === null ? f[1]![0]! : (f[1]![0] === fence ? null : fence);
    const h = fence === null && !f ? /^##\s+(.+?)\s*#*\s*$/.exec(line) : null;
    if (h && !line.startsWith('###')) {
      current = { title: h[1]!.trim(), lines: [] };
      sections.push(current);
      continue;
    }
    (current ? current.lines : notes).push(line);
  }

  sections.forEach((sec, index) => {
    const settings = new Map<StepKey, string>();
    let i = 0;
    while (i < sec.lines.length && sec.lines[i]!.trim() === '') i++;
    for (; i < sec.lines.length; i++) {
      const kv = /^([a-z]+)\s*:\s*(.*)$/.exec(sec.lines[i]!);
      if (!kv || !isStepKey(kv[1]!)) break;
      if (settings.has(kv[1] as StepKey)) problems.push({ step: index, field: kv[1], message: `“${kv[1]}” is set twice.` });
      settings.set(kv[1] as StepKey, kv[2]!);
    }
    const prompt = sec.lines.slice(i).join('\n').replace(/^\s*\n/, '').trim();
    const prev = steps[index - 1];
    const id = settings.has('id') ? unquote(settings.get('id')!) : slug(sec.title);
    const safety = unquote(settings.get('safety') ?? 'auto').toLowerCase();
    steps.push({
      id,
      title: sec.title,
      prompt,
      provider: unquote(settings.get('provider') ?? 'claude'),
      model: settings.has('model') && unquote(settings.get('model')!) !== '' ? unquote(settings.get('model')!) : null,
      effort: settings.has('effort') && unquote(settings.get('effort')!) !== '' ? unquote(settings.get('effort')!) : null,
      // Anything else is refused by the validator, with its own words for Turbo.
      safety: safety as StepSafety,
      after: settings.has('after') ? listOf(settings.get('after')!) : prev ? [prev.id] : [],
      review: settings.has('review') ? yes(settings.get('review')!) : false,
      done: unquote(settings.get('done') ?? ''),
    });
  });

  const noteText = notes.join('\n').trim();
  return {
    draft: {
      name: unquote(head.get('name') ?? ''),
      description: unquote(head.get('description') ?? ''),
      ...(noteText !== '' ? { notes: noteText } : {}),
      steps,
    },
    problems,
  };
}

const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();
const q = (s: string): string => JSON.stringify(oneLine(s));

/** The file for a workflow: parseWorkflowText reads it back as it was. */
export function formatWorkflow(w: WorkflowDraft): string {
  const out = ['---', `name: ${q(w.name)}`, `description: ${q(w.description)}`, '---', ''];
  if (w.notes?.trim()) out.push(w.notes.trim(), '');
  for (const s of w.steps) {
    out.push(`## ${oneLine(s.title)}`, `id: ${s.id}`, `provider: ${s.provider}`);
    if (s.model) out.push(`model: ${s.model}`);
    if (s.effort) out.push(`effort: ${s.effort}`);
    out.push(`safety: ${s.safety}`, `after: ${s.after.length === 0 ? 'none' : s.after.join(', ')}`);
    if (s.review) out.push('review: true');
    if (s.done.trim()) out.push(`done: ${q(s.done)}`);
    out.push('', s.prompt.trim(), '');
  }
  return `${out.join('\n').trimEnd()}\n`;
}

// ── Checking ─────────────────────────────────────────────────────────────────────────────────

/** The placeholders a prompt may use. `steps.<id>.answer` must name a step it waits for. */
export const PLACEHOLDERS = ['task', 'workflow', 'folder', 'step', 'previous'] as const;
const PLACEHOLDER = /\{\{\s*([^{}]*?)\s*\}\}/g;
const STEP_ANSWER = /^steps\.([a-z0-9-]+)\.answer$/;

/** What AGENTS.md's install rules forbid, and the push that rewrites history. */
const FORBIDDEN: { re: RegExp; words: string }[] = [
  { re: /--allow-pending\b/, words: '--allow-pending' },
  { re: /--allow-unmerged\b/, words: '--allow-unmerged' },
  { re: /\bpush\b[^\n]*\s(?:--force(?:-with-lease)?|-f)\b/, words: 'a force-push' },
];

/** Every step a step waits for, through others. */
export function upstreamOf(steps: readonly Pick<WorkflowStep, 'id' | 'after'>[], id: string): Set<string> {
  const byId = new Map(steps.map((s) => [s.id, s]));
  const seen = new Set<string>();
  const stack = [...(byId.get(id)?.after ?? [])];
  while (stack.length > 0) {
    const next = stack.pop()!;
    if (seen.has(next)) continue;
    seen.add(next);
    stack.push(...(byId.get(next)?.after ?? []));
  }
  return seen;
}

/** Everything wrong with a workflow, in words for the editor; [] when it can be saved and run. */
export function validateWorkflow(w: WorkflowDraft): WorkflowProblem[] {
  const out: WorkflowProblem[] = [];
  const name = w.name.trim();
  if (name === '') out.push({ field: 'name', message: 'Give the workflow a name.' });
  else if (name.length > MAX_NAME) out.push({ field: 'name', message: `A name has at most ${MAX_NAME} characters.` });
  if (w.description.length > MAX_DESCRIPTION) out.push({ field: 'description', message: `A description has at most ${MAX_DESCRIPTION} characters.` });
  if ((w.notes ?? '').length > MAX_NOTES) out.push({ field: 'notes', message: `Notes have at most ${MAX_NOTES} characters.` });
  if (w.steps.length === 0) out.push({ field: 'steps', message: 'A workflow needs at least one step.' });
  if (w.steps.length > MAX_STEPS) out.push({ field: 'steps', message: `A workflow has at most ${MAX_STEPS} steps.` });
  const seen = new Set<string>();
  w.steps.forEach((s, step) => {
    const at = (field: string, message: string) => out.push({ step, field, message });
    if (!ID.test(s.id) || s.id.length > 40) at('id', 'A step id is lowercase words joined by hyphens, at most 40 characters.');
    else if (seen.has(s.id)) at('id', `Two steps have the id “${s.id}”.`);
    if (s.title.trim() === '') at('title', 'Give the step a title.');
    else if (s.title.length > MAX_STEP_TITLE) at('title', `A step title has at most ${MAX_STEP_TITLE} characters.`);
    if (s.prompt.trim() === '') at('prompt', 'A step needs a prompt: what its session is asked to do.');
    else if (s.prompt.length > MAX_STEP_PROMPT) at('prompt', `A prompt has at most ${MAX_STEP_PROMPT} characters.`);
    if (!PROVIDER.test(s.provider)) at('provider', `“${s.provider}” is no provider: use claude, codex or acp:<id>.`);
    if (s.model !== null && !MODEL.test(s.model)) at('model', 'A model is an id such as claude-opus-5-5, or left empty for the default.');
    if (s.effort !== null && !MODEL.test(s.effort)) at('effort', 'A thinking level is a word such as low, medium or high, or left empty.');
    if ((s.safety as string) === 'turbo') at('safety', 'Turbo is never part of a workflow: only the owner turns it on, with their own click on a session.');
    else if (s.safety !== 'strict' && s.safety !== 'auto') at('safety', 'Safety is strict or auto.');
    if (s.done.length > MAX_DONE) at('done', `“Done when” has at most ${MAX_DONE} characters.`);
    for (const a of s.after) {
      if (a === s.id) at('after', 'A step cannot wait for itself.');
      else if (!seen.has(a)) at('after', w.steps.some((o) => o.id === a)
        ? `“${a}” comes later: a step waits only for steps above it.`
        : `There is no step “${a}” to wait for.`);
    }
    if (new Set(s.after).size !== s.after.length) at('after', 'A step waits for each step once.');
    const ups = upstreamOf(w.steps.slice(0, step + 1), s.id);
    for (const m of s.prompt.matchAll(PLACEHOLDER)) {
      const key = m[1]!;
      const answer = STEP_ANSWER.exec(key);
      if (answer) {
        if (!ups.has(answer[1]!)) at('prompt', `{{${key}}} names a step this one does not wait for, so its answer may not be there yet.`);
      } else if (!(PLACEHOLDERS as readonly string[]).includes(key)) {
        at('prompt', `{{${key}}} is not a placeholder. Use {{task}}, {{previous}}, {{steps.<id>.answer}}, {{workflow}}, {{folder}} or {{step}}.`);
      }
    }
    if (/^##(?!#)/m.test(s.prompt.replace(/^(```|~~~)[\s\S]*?^\1/gm, ''))) at('prompt', 'A line starting with “## ” starts a new step. Use ### for a heading inside a prompt.');
    for (const f of FORBIDDEN) {
      if (f.re.test(s.prompt) || f.re.test(s.done)) at('prompt', `The install rules (AGENTS.md) forbid ${f.words}; a workflow cannot ask for it.`);
    }
    if (ID.test(s.id)) seen.add(s.id);
  });
  return out;
}

/** A problem's words with where it is: "Step 2 (Fix), prompt: …". */
export function problemLine(w: Pick<WorkflowDraft, 'steps'>, p: WorkflowProblem): string {
  if (p.step === undefined) return p.message;
  const s = w.steps[p.step];
  return `Step ${p.step + 1}${s?.title.trim() ? ` (${s.title.trim()})` : ''}: ${p.message}`;
}

/** A Workflow's id from its name, unused in `taken`. */
export function freeId(name: string, taken: ReadonlySet<string>): string {
  const base = slug(name, 'workflow');
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

/** The workflow a name or id stands for: an exact id, then a name in any case. */
export function findWorkflow<W extends Pick<Workflow, 'id' | 'name'>>(list: readonly W[], wanted: string): W | undefined {
  const w = wanted.trim();
  return list.find((x) => x.id === w) ?? list.find((x) => x.name.toLowerCase() === w.toLowerCase()) ?? list.find((x) => x.id === slug(w, ''));
}

// ── Prompts ──────────────────────────────────────────────────────────────────────────────────

export interface FillContext {
  task: string;
  workflow: string;
  folder: string;
  /** The step's own title. */
  step: string;
  /** Each earlier step's answer by id (its "Step result" line left out); null: none yet; skipped ones say so. */
  answers: Readonly<Record<string, string | null>>;
  /** Titles by id, for {{previous}}. */
  titles: Readonly<Record<string, string>>;
  skipped: ReadonlySet<string>;
  /** The step's own `after`, for {{previous}}. */
  after: readonly string[];
}

/** An earlier step's answer as a prompt quotes it. */
function answerOf(id: string, ctx: FillContext): string {
  if (ctx.skipped.has(id)) return `(“${ctx.titles[id] ?? id}” was skipped.)`;
  const a = ctx.answers[id];
  return a && a.trim() ? a.trim() : `(“${ctx.titles[id] ?? id}” gave no answer.)`;
}

/** The template with its placeholders filled, in one pass: text filled in (a task, an answer) is
    never read for placeholders again. */
export function fillPrompt(template: string, ctx: FillContext): string {
  return template.replace(PLACEHOLDER, (whole, key: string) => {
    switch (key) {
      case 'task': return ctx.task.trim();
      case 'workflow': return ctx.workflow;
      case 'folder': return ctx.folder;
      case 'step': return ctx.step;
      case 'previous': return ctx.after.map((id) => `Result of “${ctx.titles[id] ?? id}”:\n${answerOf(id, ctx)}`).join('\n\n');
    }
    const m = STEP_ANSWER.exec(key);
    return m ? answerOf(m[1]!, ctx) : whole;
  });
}

/** The lines the runner adds under every step's prompt: where it is in the run, what counts as
    done, and how to say whether it got there. */
export function stepFooter(o: { workflow: string; index: number; total: number; title: string; done: string; retry?: boolean }): string {
  return [
    '---',
    `This is step ${o.index + 1} of ${o.total} (“${o.title}”) of the workflow “${o.workflow}”.${o.retry ? ' The step is being tried again: its last attempt did not get there.' : ''}`,
    o.done.trim() ? `Done when: ${o.done.trim()}` : '',
    'End your answer with one line: “Step result: done”, or “Step result: failed: <why, in one line>” when you could not get it done. A failed step stops the steps after it until the owner looks.',
  ].filter((l) => l !== '').join('\n');
}

const RESULT = /^[\s*_>`-]*step result[\s*_`]*:[\s*_`]*(done|failed|fail)\b[\s*_`]*[:—–-]?\s*(.*?)[\s*_`]*$/i;

/** What a step's answer says of itself: its last "Step result" line; null when it has none (a
    finished turn with no line counts as done). */
export function stepResult(answer: string | null | undefined): { ok: true } | { ok: false; reason: string } | null {
  if (!answer) return null;
  const lines = answer.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '').slice(-6).reverse();
  for (const l of lines) {
    const m = RESULT.exec(l);
    if (!m) continue;
    if (m[1]!.toLowerCase() === 'done') return { ok: true };
    const reason = m[2]!.trim().replace(/^["“]|["”]$/g, '');
    return { ok: false, reason: reason === '' ? 'it said it could not get it done' : reason.slice(0, 200) };
  }
  return null;
}

/** An answer without its "Step result" line, as the next step reads it. */
export function withoutResult(answer: string): string {
  return answer.split(/\r?\n/).filter((l) => !RESULT.test(l.trim())).join('\n').trim();
}

export const STEP_STATE_LABEL: Record<StepState, string> = {
  waiting: 'Waiting', queued: 'Queued', starting: 'Starting', working: 'Working', needs_you: 'Needs you',
  review: 'Your look', done: 'Done', failed: 'Failed', interrupted: 'Interrupted', blocked: 'Blocked',
  skipped: 'Skipped', stopped: 'Stopped',
};
