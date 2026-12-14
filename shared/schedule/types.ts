// Scheduled messages and routines: a prompt sent later, once or again and again, to a chat on the
// canvas, to a project's orchestrator, as a new task, or to the canvas agent. Shared by the main
// process (server/schedule), the page (web/src/schedule) and the agents' tools. When one comes due
// it goes through the run queue (shared/runs.ts) like a message sent by hand, so the project's max
// running and a busy chat hold it there; while a usage limit holds its provider it waits for the
// reset instead. See docs/schedules.md.
import type { ChatKind } from '../chatKind.ts';
import type { SessionProvider } from '../chat.ts';
import type { RunBy } from '../runs.ts';

/** Where a schedule's prompt goes. */
export type ScheduleTarget =
  /** A chat on the canvas: sent as its next turn, in its own model and permission mode. */
  | { kind: 'session'; id: string; chatKind?: ChatKind }
  /** The project orchestrator for `cwd` (the canvas agent's start_task). */
  | { kind: 'project'; cwd: string }
  /** A new chat in `cwd`, as the New session dialog starts one. */
  | {
    kind: 'new'; chatKind?: ChatKind; cwd: string; provider: SessionProvider; agent?: string; model: string | null; effort: string | null; mode: string | null;
    title: string | null;
  }
  /** A new conversation with the canvas agent. */
  | { kind: 'agent' }
  /** A reusable workflow (server/workflows) run in `cwd`, by id or name; the prompt is its task. */
  | { kind: 'workflow'; cwd: string; workflow: string }
  /** A built-in routine's own work (RoutineId): what it does is decided when it runs. */
  | { kind: 'routine' };

/** When a schedule comes due. */
export type ScheduleWhen =
  /** Once, at an instant (epoch ms): "in 2 hours", "tomorrow at 09:00". */
  | { kind: 'once'; at: number }
  /** Again and again, by a five-field cron on the owner's wall clock (shared/schedule/cron.ts). */
  | { kind: 'cron'; cron: string }
  /** When a usage limit that holds its provider resets: once, or each time (`repeat`). */
  | { kind: 'limitReset'; repeat: boolean };

export const RESET_UNAVAILABLE = 'Usage limit resets require a Claude or Codex target. Choose Once or Repeat.';
export function supportsReset(target: ScheduleTarget, provider?: SessionProvider): boolean {
  return target.kind !== 'workflow' && !(target.kind === 'new' && target.provider === 'acp')
    && !(target.kind === 'session' && provider === 'acp');
}

export const ROUTINE_IDS = ['resume-limit', 'nightly-release', 'morning-summary', 'process-report'] as const;
export type RoutineId = typeof ROUTINE_IDS[number];

/** What became of one run. queued: in the run queue, not sent yet. sent: delivered (or started).
    skipped: nothing to do, or held back on purpose (not a failure). failed: it could not be sent.
    cancelled: taken out of the queue before it was sent. */
export type ScheduleOutcome = 'queued' | 'sent' | 'skipped' | 'failed' | 'cancelled';

export interface ScheduleRun {
  id: string;
  /** When it was due; for a manual run, when Run now was pressed. */
  dueAt: number;
  /** When it went. */
  at: number;
  /** It came due while the app was closed (or asleep), and went on the next chance. */
  late: boolean;
  /** Run now, not the clock. */
  manual: boolean;
  /** It waited for a usage limit to reset first. */
  waitedForLimit?: boolean;
  outcome: ScheduleOutcome;
  /** One line: what happened, in plain words. */
  detail: string;
  /** The queued run carrying it (shared/runs.ts), while it is in the queue. */
  runId?: string;
  /** The chat it went to, for the history's link. */
  sessionId?: string;
}

export interface Schedule {
  id: string;
  title: string;
  target: ScheduleTarget;
  prompt: string;
  when: ScheduleWhen;
  paused: boolean;
  /** Why it paused by itself (several failures in a row); absent when the owner paused it. */
  pausedReason?: string;
  by: RunBy;
  createdAt: number;
  updatedAt: number;
  /** The next time it comes due (epoch ms); null for a limit trigger, or a one-off that has run. */
  nextAt: number | null;
  /** A one-off that has run. */
  done: boolean;
  /** Failed runs in a row; three pause a recurring schedule. */
  failures: number;
  /** A limit trigger: when a limit was first seen holding its provider (it runs once that resets). */
  armedAt?: number;
  /** It came due while a usage limit held its provider, and waits for the reset. */
  heldSince?: number;
  /** A built-in routine (Settings → Routines). */
  routine?: RoutineId;
  /** The last runs, newest first (at most HISTORY_KEEP). */
  history: ScheduleRun[];
}

/** A schedule as the page and the tools see it. */
export interface ScheduleView extends Schedule {
  /** The card the clock badge goes on: the chat, or the project orchestrator's card. */
  node: string | null;
  /** "the chat Fix login", "the orchestrator of agent-canvas", "a new chat in garden-sim", "the canvas agent". */
  targetLabel: string;
  status: 'scheduled' | 'waiting-limit' | 'paused' | 'done';
  /** When a usage limit holds it: when that resets, when known. */
  limitResetsAt?: number | null;
}

/** What a new schedule is made from. */
export interface ScheduleDraft {
  title?: string;
  target: ScheduleTarget;
  prompt: string;
  when: ScheduleWhen;
  paused?: boolean;
}

/** The page's changes (main checks each with parseScheduleOp). */
export type ScheduleOp =
  | { type: 'create'; draft: ScheduleDraft }
  | { type: 'update'; id: string; title?: string; prompt?: string; when?: ScheduleWhen; target?: ScheduleTarget }
  | { type: 'pause'; id: string; paused: boolean }
  | { type: 'runNow'; id: string }
  | { type: 'delete'; id: string }
  /** A routine's switch: on creates it from its template (or resumes it), off pauses it. */
  | { type: 'routine'; routine: RoutineId; on: boolean };

/** The chats and projects a schedule can go to, for the picker. */
export interface ScheduleTargets {
  sessions: { id: string; name: string; folder: string; provider: SessionProvider }[];
  projects: { cwd: string; name: string }[];
}

/** A built-in routine, for Settings → Routines. */
export interface RoutineInfo {
  id: RoutineId;
  title: string;
  description: string;
  /** Its schedule once the owner has turned it on (it may since be paused); null: never on. */
  scheduleId: string | null;
  /** Why it cannot run on this copy of the app (say, one not built from a checkout), else null. */
  unavailable: string | null;
}

export interface ScheduleState {
  schedules: ScheduleView[];
  routines: RoutineInfo[];
  /** The owner's time zone, as the Mac has it. */
  zone: string;
}

export const HISTORY_KEEP = 10;
/** Failed runs in a row that pause a recurring schedule. */
export const FAILURES_TO_PAUSE = 3;
/** A run this long past its time went late. */
export const LATE_MS = 90_000;
/** Recurring runs at least this far apart. */
export const MIN_GAP_MS = 5 * 60_000;
export const MAX_SCHEDULES = 200;
export const MAX_TITLE = 100;
export const MAX_SCHEDULE_PROMPT = 20_000;

export const isRecurring = (w: ScheduleWhen): boolean => w.kind === 'cron' || (w.kind === 'limitReset' && w.repeat);
