// Checking schedules field by field: those read from schedules.json (a damaged one is dropped,
// never the whole file) and the changes the page sends (parseScheduleOp), which hold only known
// fields once checked.
import { isChatKind } from '../chatKind.ts';
import { isCron } from './cron.ts';
import {
  MAX_SCHEDULE_PROMPT, MAX_TITLE, ROUTINE_IDS,
  type RoutineId, type Schedule, type ScheduleDraft, type ScheduleOp, type ScheduleRun, type ScheduleTarget, type ScheduleWhen,
} from './types.ts';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isNullStr = (v: unknown): v is string | null => v === null || typeof v === 'string';
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isId = (v: unknown): v is string => isStr(v) && v !== '' && v.length <= 512;
const isPath = (v: unknown): v is string => isStr(v) && v.startsWith('/') && v.length <= 4096;
export const isRoutineId = (v: unknown): v is RoutineId => (ROUTINE_IDS as readonly unknown[]).includes(v);

export function isTarget(v: unknown): v is ScheduleTarget {
  if (!isRecord(v) || (v.chatKind !== undefined && !isChatKind(v.chatKind))) return false;
  switch (v.kind) {
    case 'session': return isId(v.id);
    case 'project': return isPath(v.cwd);
    case 'new':
      return isPath(v.cwd) && (v.provider === 'claude' || v.provider === 'codex' || v.provider === 'acp')
        && isNullStr(v.model) && isNullStr(v.effort) && isNullStr(v.mode) && isNullStr(v.title) && (v.agent === undefined || isId(v.agent));
    case 'workflow': return isPath(v.cwd) && isStr(v.workflow) && v.workflow.trim() !== '' && v.workflow.length <= 120;
    case 'agent': case 'routine': return true;
    default: return false;
  }
}

export function isWhen(v: unknown): v is ScheduleWhen {
  if (!isRecord(v)) return false;
  if (v.kind === 'once') return isTime(v.at);
  if (v.kind === 'cron') return isStr(v.cron) && v.cron.length <= 200 && isCron(v.cron);
  if (v.kind === 'limitReset') return typeof v.repeat === 'boolean';
  return false;
}

const OUTCOMES = ['queued', 'sent', 'skipped', 'failed', 'cancelled'];
function isRun(v: unknown): v is ScheduleRun {
  return isRecord(v) && isId(v.id) && isTime(v.dueAt) && isTime(v.at) && typeof v.late === 'boolean' && typeof v.manual === 'boolean'
    && (v.waitedForLimit === undefined || typeof v.waitedForLimit === 'boolean')
    && OUTCOMES.includes(v.outcome as string) && isStr(v.detail)
    && (v.runId === undefined || isId(v.runId)) && (v.sessionId === undefined || isId(v.sessionId));
}

export function isSchedule(v: unknown): v is Schedule {
  return isRecord(v) && isId(v.id) && isStr(v.title) && isTarget(v.target) && isStr(v.prompt) && isWhen(v.when)
    && typeof v.paused === 'boolean' && (v.pausedReason === undefined || isStr(v.pausedReason))
    && (v.by === 'owner' || v.by === 'agent' || v.by === 'orchestrator')
    && isTime(v.createdAt) && isTime(v.updatedAt) && (v.nextAt === null || isTime(v.nextAt)) && typeof v.done === 'boolean'
    && typeof v.failures === 'number' && Number.isInteger(v.failures) && v.failures >= 0
    && (v.armedAt === undefined || isTime(v.armedAt)) && (v.heldSince === undefined || isTime(v.heldSince))
    && (v.routine === undefined || isRoutineId(v.routine))
    && Array.isArray(v.history) && v.history.every(isRun);
}

/** A fresh draft holding only the known fields, or a TypeError. */
export function parseDraft(v: unknown): ScheduleDraft {
  if (!isRecord(v)) throw new TypeError('a schedule must be an object');
  if (!isTarget(v.target) || v.target.kind === 'routine') throw new TypeError('not a schedule target');
  if (!isStr(v.prompt) || v.prompt.length > MAX_SCHEDULE_PROMPT) throw new TypeError('a schedule needs a prompt');
  if (!isWhen(v.when)) throw new TypeError('not a schedule time');
  if (v.title !== undefined && (!isStr(v.title) || v.title.length > MAX_TITLE)) throw new TypeError('a title must be short text');
  if (v.paused !== undefined && typeof v.paused !== 'boolean') throw new TypeError('paused must be true or false');
  return {
    target: copyTarget(v.target), prompt: v.prompt, when: { ...v.when } as ScheduleWhen,
    ...(v.title !== undefined ? { title: v.title } : {}), ...(v.paused !== undefined ? { paused: v.paused } : {}),
  };
}

function copyTarget(t: ScheduleTarget): ScheduleTarget {
  switch (t.kind) {
    case 'session': return { kind: 'session', id: t.id, ...(t.chatKind && { chatKind: t.chatKind }) };
    case 'project': return { kind: 'project', cwd: t.cwd };
    case 'new': return {
      kind: 'new', ...(t.chatKind && { chatKind: t.chatKind }), cwd: t.cwd, provider: t.provider, model: t.model, effort: t.effort, mode: t.mode, title: t.title,
      ...(t.agent !== undefined ? { agent: t.agent } : {}),
    };
    case 'agent': return { kind: 'agent' };
    case 'workflow': return { kind: 'workflow', cwd: t.cwd, workflow: t.workflow };
    case 'routine': return { kind: 'routine' };
  }
}

/** A fresh ScheduleOp holding only the known fields, or a TypeError. */
export function parseScheduleOp(value: unknown): ScheduleOp {
  if (!isRecord(value)) throw new TypeError('a schedule op must be an object');
  const v = value;
  switch (v.type) {
    case 'create': return { type: 'create', draft: parseDraft(v.draft) };
    case 'update': {
      if (!isId(v.id)) break;
      if (v.title !== undefined && (!isStr(v.title) || v.title.length > MAX_TITLE)) break;
      if (v.prompt !== undefined && (!isStr(v.prompt) || v.prompt.length > MAX_SCHEDULE_PROMPT)) break;
      if (v.when !== undefined && !isWhen(v.when)) break;
      if (v.target !== undefined && (!isTarget(v.target) || v.target.kind === 'routine')) break;
      return {
        type: 'update', id: v.id,
        ...(v.title !== undefined ? { title: v.title as string } : {}),
        ...(v.prompt !== undefined ? { prompt: v.prompt as string } : {}),
        ...(v.when !== undefined ? { when: { ...(v.when as ScheduleWhen) } } : {}),
        ...(v.target !== undefined ? { target: copyTarget(v.target as ScheduleTarget) } : {}),
      };
    }
    case 'pause':
      if (isId(v.id) && typeof v.paused === 'boolean') return { type: 'pause', id: v.id, paused: v.paused };
      break;
    case 'runNow': case 'delete':
      if (isId(v.id)) return { type: v.type, id: v.id };
      break;
    case 'routine':
      if (isRoutineId(v.routine) && typeof v.on === 'boolean') return { type: 'routine', routine: v.routine, on: v.on };
      break;
  }
  throw new TypeError('not a schedule op');
}
