// The agents' tools for schedules: the canvas agent's (scheduleTools, over CanvasApi.schedules)
// and a project orchestrator's (projectScheduleTools, limited to its project). Both share names
// and parameters, so a later caller (reusable workflows) can schedule through either:
//
//   schedule_message { prompt, when, to, session?, folder?, provider?, model?, effort?, mode?, title? }
//   list_schedules   { id? }
//   update_schedule  { id, when?, prompt?, title?, paused? }
//   cancel_schedule  { id }
//
// Making or changing a schedule is not `safe`: it goes through the same owner-consent gate as
// start_task and create_chat (asked in Ask or Read only mode). A scheduled run does only what the
// same message sent by hand would: it goes through the run queue to the chat in its own model and
// permission mode, and never raises them. Routines (Settings → Routines) are the owner's alone:
// the tools list them but never change them. Importing this file never runs tools.ts first.
import path from 'node:path';
import { z } from 'zod';
import { chatKindArg } from '../agent/chatKindArg.ts';
import { parseProviderName } from '../../shared/acp.ts';
import type { RunBy } from '../../shared/runs.ts';
import type { SessionView } from '../../shared/types.ts';
import type { Schedule, ScheduleDraft, ScheduleTarget, ScheduleView, ScheduleWhen } from '../../shared/schedule/types.ts';
import { clockWords, nextWords, parseWhen, whenWords } from '../../shared/schedule/words.ts';
import type { CanvasApi, CanvasTool, define as Define } from '../agent/tools.ts';
import { findWorkflow } from '../../shared/workflows.ts';
import type { WorkflowsApi } from '../workflows/service.ts';

/** What the tools need of the schedules (ScheduleClock implements it). */
export interface SchedulesApi {
  create(draft: ScheduleDraft, by: RunBy): Schedule;
  update(id: string, change: { title?: string; prompt?: string; when?: ScheduleWhen }): Schedule;
  pause(id: string, paused: boolean): Schedule;
  remove(id: string): void;
  views(): ScheduleView[];
  nowMs(): number;
  timeZone(): string;
}

const ok = (text: string) => ({ text, isError: false });

export const whenArg = z.string().trim().min(1).max(200).describe(
  'When, in the owner\'s local time: once ("in 2 hours", "at 14:30", "tomorrow at 09:00", "monday at 10:00", "2026-12-01 09:00"), recurring ("every weekday at 09:00", "every night at 02:00", "every monday at 10:00", "every hour", "every 30 minutes", or a five-field cron such as "0 9 * * 1-5"), or "when the usage limit resets" ("each time the usage limit resets" for every reset). Use a time or rhythm for workflows and ACP chats. Recurring runs are at least 5 minutes apart.');
const promptArg = z.string().trim().min(1).max(20_000).describe('The message sent when it runs, complete in itself: the reader has only this.');
const titleArg = z.string().trim().min(1).max(100).optional().describe('A short name for the schedule (and, for new_task, the chat\'s title).');
const idArg = z.string().describe('A schedule id (sch-…) from list_schedules.');

/** One schedule in a line, for a result. */
export function scheduleLine(v: ScheduleView, now: number, zone: string): string {
  const next = v.status === 'paused' ? `paused${v.pausedReason ? ` (${v.pausedReason})` : ''}`
    : v.status === 'done' ? 'done'
      : v.status === 'waiting-limit' ? `waiting for the usage limit to reset${v.limitResetsAt ? ` (${clockWords(v.limitResetsAt, now, zone)})` : ''}`
        : v.when.kind === 'limitReset' ? 'runs when a usage limit that holds it resets' : `next ${nextWords(v.nextAt, now, zone)}`;
  return `${v.id} "${v.title}" → ${v.targetLabel}: ${whenWords(v.when, now, zone)}; ${next}.`;
}

/** A schedule as list_schedules reports it. */
function listed(v: ScheduleView, now: number, zone: string) {
  return {
    id: v.id, title: v.title, to: v.targetLabel, target: v.target, when: whenWords(v.when, now, zone), status: v.status,
    ...(v.nextAt !== null && v.status === 'scheduled' ? { next: nextWords(v.nextAt, now, zone), nextAt: new Date(v.nextAt).toISOString() } : {}),
    ...(v.pausedReason ? { pausedReason: v.pausedReason } : {}),
    ...(v.routine ? { routine: v.routine } : {}),
    by: v.by, prompt: v.prompt.length > 300 ? `${v.prompt.slice(0, 299)}…` : v.prompt,
    lastRuns: v.history.slice(0, 3).map((r) => ({ at: new Date(r.at).toISOString(), outcome: r.outcome, detail: r.detail, ...(r.late ? { late: true } : {}), ...(r.sessionId ? { chat: r.sessionId } : {}) })),
  };
}

function apiOf(api: CanvasApi): SchedulesApi {
  if (!api.schedules) throw new Error('Schedules are not available here.');
  return api.schedules;
}

function newTarget(folder: string, args: { provider?: string; model?: string; effort?: string; mode?: string; title?: string }): ScheduleTarget {
  const p = parseProviderName(args.provider ?? 'claude');
  if (p === null) throw new Error(`${args.provider} is no provider: use claude, codex or acp:<id>.`);
  return {
    kind: 'new', cwd: folder, provider: p.provider, ...('agent' in p ? { agent: p.agent } : {}),
    model: args.model ?? null, effort: args.effort ?? null, mode: args.mode ?? null, title: args.title ?? null,
  };
}

/** A workflow schedule's target: the workflow must exist in the folder's project now. */
async function workflowTarget(folder: string, wanted: string | undefined, workflows: WorkflowsApi | undefined): Promise<ScheduleTarget> {
  if (!wanted?.trim()) throw new Error('Name the workflow (list_workflows lists them).');
  if (!workflows) throw new Error('Workflows are not available here.');
  const list = await workflows.list(folder);
  const w = findWorkflow(list, wanted);
  if (!w) throw new Error(`No workflow “${wanted}” in this project. There are: ${list.map((x) => x.name).join(', ') || 'none'}.`);
  return { kind: 'workflow', cwd: folder, workflow: w.id };
}

const routineRefusal = 'That is a routine: the owner switches routines in Settings → Routines.';

/** The canvas agent's schedule tools. */
export function scheduleTools(define: typeof Define): CanvasTool[] {
  return [
    define({
      name: 'schedule_message',
      description: 'Schedules a message to send later, once or on a rhythm, in the owner\'s local time: to a session on the canvas (to: "session", with its id), to a project\'s orchestrator as a task (to: "project", with the project folder), as a new chat in a folder (to: "new_task", with the folder and optionally provider, model, effort and mode), as a reusable workflow\'s run in a folder with the message as its task (to: "workflow", with the folder and the workflow\'s name or id from list_workflows), or to a new conversation with you (to: "canvas_agent"). When it comes due it goes through the run queue as the same message sent by hand would: a busy session gets it after its turn, a project at its max running holds it, and while a usage limit holds its provider it waits for the reset. It answers with the schedule id and the next run in words. The owner may be asked to approve it.',
      shape: {
        prompt: promptArg, when: whenArg, kind: chatKindArg,
        to: z.enum(['session', 'project', 'new_task', 'canvas_agent', 'workflow']),
        session: z.string().optional().describe('For to "session": its id from canvas_overview.'),
        folder: z.string().optional().describe('For to "project", "new_task" or "workflow": an absolute folder path.'),
        workflow: z.string().max(120).optional().describe('For to "workflow": its name or id (list_workflows).'),
        provider: z.string().optional().describe('For new_task: claude (default), codex, or acp:<id>.'),
        model: z.string().optional(), effort: z.string().optional(), mode: z.string().optional(),
        title: titleArg,
      },
      safe: false,
      handler: async (api, args) => {
        const s = apiOf(api);
        let target: ScheduleTarget;
        if (args.to === 'session') {
          if (!args.session) throw new Error('Give the session\'s id.');
          if (!api.snapshot().sessions.some((v) => v.id === args.session)) throw new Error(`No session has the id ${args.session}. canvas_overview lists them.`);
          target = { kind: 'session', id: args.session };
        } else if (args.to === 'project' || args.to === 'new_task' || args.to === 'workflow') {
          if (!args.folder || !path.isAbsolute(args.folder)) throw new Error('Give the folder as an absolute path (find_folders finds one).');
          const folder = path.resolve(args.folder);
          if (await api.folderKind(folder) !== 'dir') throw new Error(`${folder} is not a folder on this Mac.`);
          target = args.to === 'project' ? { kind: 'project', cwd: folder } : args.to === 'workflow' ? await workflowTarget(folder, args.workflow, api.workflows) : newTarget(folder, args);
        } else {
          target = { kind: 'agent' };
        }
        const when = parseWhen(args.when, s.nowMs(), s.timeZone());
        if (args.kind) {
          if (target.kind !== 'session' && target.kind !== 'new') throw new Error('A chat kind applies to a worker session or a new task.');
          target.chatKind = args.kind;
        }
        const made = s.create({ target, prompt: args.prompt, when, ...(args.title ? { title: args.title } : {}) }, 'agent');
        const view = s.views().find((v) => v.id === made.id)!;
        return ok(`Scheduled ${scheduleLine(view, s.nowMs(), s.timeZone())} The owner sees it in Settings → Routines${view.node ? ' and as a clock on its card' : ''}; cancel_schedule takes it away.`);
      },
    }),
    define({
      name: 'list_schedules',
      description: 'The scheduled messages and routines: each one\'s target, rhythm, next run in words, status (scheduled, waiting for a usage limit to reset, paused, done) and its last runs with their outcome. One by id, or all.',
      shape: { id: idArg.optional() }, safe: true, readOnly: true,
      handler: async (api, { id }) => {
        const s = apiOf(api);
        const now = s.nowMs();
        const zone = s.timeZone();
        const views = s.views().filter((v) => id === undefined || v.id === id);
        if (id !== undefined && views.length === 0) throw new Error(`No schedule is ${id}.`);
        return ok(JSON.stringify({ zone, schedules: views.map((v) => listed(v, now, zone)) }));
      },
    }),
    define({
      name: 'update_schedule',
      description: 'Changes a schedule: its time (when), message, name, or pauses and resumes it (paused). A resumed recurring schedule runs next at its next time from now. Routines are the owner\'s and cannot be changed here. The owner may be asked to approve it.',
      shape: { id: idArg, when: whenArg.optional(), prompt: promptArg.optional(), title: titleArg, paused: z.boolean().optional() },
      safe: false,
      handler: async (api, args) => {
        const s = apiOf(api);
        const v = s.views().find((x) => x.id === args.id);
        if (!v) throw new Error(`No schedule is ${args.id}.`);
        if (v.routine) throw new Error(routineRefusal);
        return ok(update(s, args));
      },
    }),
    define({
      name: 'cancel_schedule',
      description: 'Deletes a scheduled message: it never runs again (a run already in the queue stays there; cancel_queued takes that back). Routines are the owner\'s and cannot be cancelled here. The owner may be asked to approve it.',
      shape: { id: idArg }, safe: false,
      handler: async (api, { id }) => {
        const s = apiOf(api);
        const v = s.views().find((x) => x.id === id);
        if (!v) throw new Error(`No schedule is ${id}.`);
        if (v.routine) throw new Error(routineRefusal);
        s.remove(id);
        return ok(`Cancelled ${id} "${v.title}".`);
      },
    }),
  ];
}

function update(s: SchedulesApi, args: { id: string; when?: string; prompt?: string; title?: string; paused?: boolean }): string {
  if (args.when === undefined && args.prompt === undefined && args.title === undefined && args.paused === undefined) throw new Error('Say what to change: when, prompt, title or paused.');
  if (args.when !== undefined || args.prompt !== undefined || args.title !== undefined) {
    s.update(args.id, {
      ...(args.when !== undefined ? { when: parseWhen(args.when, s.nowMs(), s.timeZone()) } : {}),
      ...(args.prompt !== undefined ? { prompt: args.prompt } : {}),
      ...(args.title !== undefined ? { title: args.title } : {}),
    });
  }
  if (args.paused !== undefined) s.pause(args.id, args.paused);
  const view = s.views().find((x) => x.id === args.id)!;
  return `Changed ${scheduleLine(view, s.nowMs(), s.timeZone())}`;
}

/** What a project orchestrator's schedule tools need. */
export interface ProjectScheduleDeps {
  secondary?(): string | null;
  folder: string;
  schedules(): SchedulesApi | undefined;
  /** A worker chat in this project, or a thrown error naming project_chats. */
  worker(id: string): Promise<SessionView>;
  /** The worker chats in this project. */
  workers(): Promise<SessionView[]>;
  /** A checkout belonging to this project. */
  inProject(cwd: string): Promise<boolean>;
  /** Reusable workflows, for to: "workflow". */
  workflows?(): WorkflowsApi | undefined;
}

/** A project orchestrator's schedule tools: the same names and parameters, for its own project. */
export function projectScheduleTools(define: typeof Define, deps: ProjectScheduleDeps): CanvasTool[] {
  const api = (): SchedulesApi => {
    const s = deps.schedules();
    if (!s) throw new Error('Schedules are not available here.');
    return s;
  };
  /** The project's schedules: to its workers, its orchestrator, or new chats in its checkouts. */
  const mine = async (): Promise<ScheduleView[]> => {
    const ids = new Set((await deps.workers()).map((w) => w.id));
    const views = api().views();
    const kept = await Promise.all(views.map(async (v) => {
      if (v.routine) return false;
      const t = v.target;
      if (t.kind === 'session') return ids.has(t.id) || t.id === deps.secondary?.();
      if (t.kind === 'project') return path.resolve(t.cwd) === path.resolve(deps.folder);
      if (t.kind === 'new' || t.kind === 'workflow') return deps.inProject(t.cwd);
      return false;
    }));
    return views.filter((_, i) => kept[i]);
  };
  const own = async (id: string): Promise<ScheduleView> => {
    const v = (await mine()).find((x) => x.id === id);
    if (!v) throw new Error(`No schedule of this project is ${id}. list_schedules lists them.`);
    return v;
  };
  return [
    define({
      name: 'schedule_message',
      description: 'Schedules a message to send later in this project, once or on a rhythm, in the owner\'s local time: to a worker chat (to: "session", with its id from project_chats), to yourself as a task (to: "project"), as a new worker chat (to: "new_task", with a checkout of this project as folder, defaulting to the primary one, and optionally provider, model, effort and mode), or as a reusable workflow\'s run with the message as its task (to: "workflow", with its name or id from list_workflows). When due it goes through the run queue as continue_chat or create_chat would: a busy chat gets it after its turn, the project\'s max running holds it, and while a usage limit holds its provider it waits for the reset. The owner may be asked to approve it.',
      shape: {
        prompt: promptArg, when: whenArg, kind: chatKindArg,
        to: z.enum(['session', 'project', 'new_task', 'workflow']),
        session: z.string().optional().describe('For to "session": a worker chat id from project_chats.'),
        workflow: z.string().max(120).optional().describe('For to "workflow": its name or id (list_workflows).'),
        folder: z.string().optional().describe('For to "new_task": a checkout of this project (absolute path); defaults to the primary folder.'),
        provider: z.string().optional().describe('For new_task: claude (default), codex, or acp:<id>.'),
        model: z.string().optional(), effort: z.string().optional(), mode: z.string().optional(),
        title: titleArg,
      },
      safe: false,
      handler: async (_, args) => {
        const s = api();
        let target: ScheduleTarget;
        if (args.to === 'session') {
          if (!args.session) throw new Error('Give the worker chat\'s id.');
          await deps.worker(args.session);
          target = { kind: 'session', id: args.session };
        } else if (args.to === 'project') {
          const id = deps.secondary?.();
          target = id ? { kind: 'session', id } : { kind: 'project', cwd: deps.folder };
        } else if (args.to === 'workflow') {
          const folder = args.folder ? path.resolve(args.folder) : deps.folder;
          if (args.folder && !await deps.inProject(folder)) throw new Error('Choose a checkout belonging to this project.');
          target = await workflowTarget(folder, args.workflow, deps.workflows?.());
        } else {
          const folder = args.folder ? path.resolve(args.folder) : deps.folder;
          if (args.folder && !await deps.inProject(folder)) throw new Error('Choose a checkout belonging to this project.');
          target = newTarget(folder, args);
        }
        const when = parseWhen(args.when, s.nowMs(), s.timeZone());
        if (args.kind) {
          if (target.kind !== 'session' && target.kind !== 'new') throw new Error('A chat kind applies to a worker session or a new task.');
          target.chatKind = args.kind;
        }
        const made = s.create({ target, prompt: args.prompt, when, ...(args.title ? { title: args.title } : {}) }, 'orchestrator');
        const view = s.views().find((v) => v.id === made.id)!;
        return ok(`Scheduled ${scheduleLine(view, s.nowMs(), s.timeZone())} cancel_schedule takes it away.`);
      },
    }),
    define({
      name: 'list_schedules',
      description: 'This project\'s scheduled messages: target, rhythm, next run in words, status and last runs. One by id, or all.',
      shape: { id: idArg.optional() }, safe: true, readOnly: true,
      handler: async (_, { id }) => {
        const s = api();
        const views = (await mine()).filter((v) => id === undefined || v.id === id);
        if (id !== undefined && views.length === 0) throw new Error(`No schedule of this project is ${id}.`);
        return ok(JSON.stringify({ zone: s.timeZone(), schedules: views.map((v) => listed(v, s.nowMs(), s.timeZone())) }));
      },
    }),
    define({
      name: 'update_schedule',
      description: 'Changes one of this project\'s schedules: its time (when), message, name, or pauses and resumes it. The owner may be asked to approve it.',
      shape: { id: idArg, when: whenArg.optional(), prompt: promptArg.optional(), title: titleArg, paused: z.boolean().optional() },
      safe: false,
      handler: async (_, args) => { await own(args.id); return ok(update(api(), args)); },
    }),
    define({
      name: 'cancel_schedule',
      description: 'Deletes one of this project\'s scheduled messages: it never runs again. The owner may be asked to approve it.',
      shape: { id: idArg }, safe: false,
      handler: async (_, { id }) => {
        const v = await own(id);
        api().remove(id);
        return ok(`Cancelled ${id} "${v.title}".`);
      },
    }),
  ];
}
