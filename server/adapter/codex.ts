import { historicalActivation } from '../plans/legacyActivation.ts';
import { assignmentEvidence, walkthroughPassed } from '../agent/assignmentEvidence.ts';
import { coordinationNote } from '../agent/assignmentPrompt.ts';
import type { AssignmentEvidence, WorkerAssignment } from '../../shared/types.ts';
import { declaredOutcome } from '../../shared/outcome.ts';
import { submissionKey, operationTitle } from '../../shared/operations.ts';
// Reads local Codex thread metadata and turn history through read-only SQLite connections.
import type { CodexTurnLedger } from '../engines/codex/turnLedger.ts';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { ActivityEntry, RunStep, SessionInterruption, SessionView } from '../../shared/types.ts';
import { codexFailure } from '../interruptions.ts';
import { asyncQuestionId, questionReply, unwrapShell } from '../engines/codex/map.ts';
import { titleFromPreview } from '../engines/codex/title.ts';
import { folderOf } from '../activity.ts';
import { readWindow } from './transcript.ts';
import { promptLine } from '../../shared/attachments.ts';
import { answerBody, openQuestion, turnOutcome, type Outcome, type TurnStep } from '../../shared/outcome.ts';

const THREAD_LIMIT = 40;
const ACTIVE_WINDOW_MS = 15 * 60_000;
const MAX_TEXT = 2000;

interface Thread {
  id: string;
  cwd: string;
  projectRoot: string | null;
  rolloutPath: string;
  name: string | null;
  title: string | null;
  preview: string | null;
  createdAt: number;
  updatedAt: number;
  branch: string | null;
  model: string | null;
  effort?: string | null;
}

interface History {
  turnId?: string | null;
  lastPromptAt?: number;
  recentSteps?: RunStep[];
  commentary?: string | null;
  status: string;
  /** The limit or error a failed turn ended on. */
  interruption?: SessionInterruption | null;
  startedAt: number | null;
  completedAt: number | null;
  lastPrompt: string | null;
  lastAnswer: string | null;
  /** A question Codex asked that no user message has followed yet: its title, or '' when it has none. */
  question: string | null;
  /** What the last finished turn amounts to (shared/outcome.ts). */
  outcome?: Outcome;
  /** The question the last finished turn's answer puts to the owner as its own block. */
  openQuestion?: string | null;
}

/** The most steps of one turn read for its outcome. */
export const OUTCOME_STEPS = 400;

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim().slice(0, MAX_TEXT) : null;
/** An answer without its Outcome line: the outcome travels on its own (History.outcome). */
const answered = (value: unknown): string | null => {
  const t = text(value);
  return t === null ? null : text(answerBody(t));
};
/** What the owner said, without the block of files attached to it. */
const said = (value: unknown): string | null => {
  const t = text(value);
  return t === null ? null : promptLine(t) || null;
};

function threadTitle(thread: Thread): string {
  const preview = text(thread.preview);
  const title = text(thread.title);
  // Codex can store the first message in both `title` and `preview` when a thread is unnamed.
  return text(thread.name) ?? (title !== preview ? title : null) ?? titleFromPreview(preview ?? '');
}

/** The title of the first question an agent message asks, '' when it asks untitled ones, else null.
    Codex asks with `request_user_input_async`: the turn runs on, and only this message tells it. */
function questionOf(questions: unknown): string | null {
  if (!Array.isArray(questions) || questions.length === 0) return null;
  const first = questions[0] as Record<string, unknown> | null;
  return text(first?.title) ?? text(first?.question) ?? '';
}

/** A reply envelope settles only the async question IDs in its rows. Older logs
    without IDs retain the original ordinary-message boundary. */
function collectQuestions(pending: Map<string, string>, id: unknown, questions: unknown) {
  if (!Array.isArray(questions)) return;
  questions.forEach((q, index) => {
    const key = asyncQuestionId(typeof id === 'string' ? id : '', index);
    pending.set(key, text(q?.title) ?? text(q?.question) ?? '');
  });
}
function applyQuestionMessage(pending: Map<string, string>, message: string) {
  const reply = questionReply(message);
  if (reply.questionAnswers) for (const id of Object.keys(reply.questionAnswers)) pending.delete(id);
  else pending.clear();
  return reply.text;
}

/** Native log for a specific thread, without opening a provider session. */
export async function codexRolloutPath(home: string, id: string): Promise<string | null> {
  const file = databasePath(home, await fs.readdir(home), 'state');
  if (!file) return null;
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const row = db.prepare('SELECT rollout_path FROM threads WHERE id = ?').get(id);
    return typeof row?.rollout_path === 'string' ? row.rollout_path : null;
  } finally { db.close(); }
}

// Keep the usual short projection. Artifact helper scripts need their closing
// delimiter so that writes after it are still visible to the outcome reader.
export const OUTCOME_FIELDS = `SELECT item_type AS type, json_extract(item_json, '$.status') AS status, json_extract(item_json, '$.exitCode') AS exitCode,
           substr(json_extract(item_json, '$.command'), 1,
             CASE WHEN (instr(substr(json_extract(item_json, '$.command'), 1, 2000), '$AGENT_CANVAS_ARTIFACTS/')
               OR instr(substr(json_extract(item_json, '$.command'), 1, 512), '/.agent-canvas/artifacts/'))
               AND length(json_extract(item_json, '$.command')) <= 16384 THEN 16384 ELSE 2000 END) AS command, json_extract(item_json, '$.tool') AS tool,
           (SELECT group_concat(json_extract(c.value, '$.path'), char(10)) FROM json_each(item_json, '$.changes') AS c) AS files
    FROM thread_items`;

export function outcomeStep(row: Record<string, unknown>): TurnStep {
  const done = row.status === 'completed' ? true : row.status === 'failed' || row.status === 'declined' ? false : null;
  if (row.type === 'fileChange') return { kind: 'edit', text: typeof row.files === 'string' && row.files !== '' ? row.files : 'fileChange', ok: done };
  if (row.type === 'commandExecution') {
    return { kind: 'command', text: unwrapShell(typeof row.command === 'string' ? row.command : ''), ok: done === false || row.status === 'interrupted' ? false : typeof row.exitCode === 'number' ? row.exitCode === 0 : done };
  }
  return { kind: 'tool', text: typeof row.tool === 'string' ? row.tool : 'tool', ok: done };
}

/** Read marked prompts and bounded evidence for known receipts once at startup.
    A missing index or older schema leaves the receipt intact. */
export async function legacyAssignmentDetails(home: string, assignments: readonly WorkerAssignment[],
  linked: ReadonlySet<string> = new Set(), artifactDir?: (worker: string) => string, installs: ReadonlySet<string> = new Set()) {
  const names = new Map<string, { title: string; reason?: string; evidence?: AssignmentEvidence }>();
  const blocked = new Set(assignments.filter(a => a.outcome === 'blocked' && !a.reason).map(a => a.id));
  const recover = new Set(assignments.filter(a => linked.has(a.id) && ['finished', 'unknown'].includes(a.outcome)
    && (installs.has(a.id) || !a.evidence || a.evidence.outcome.kind === 'unverified' && !a.evidence.walkthroughPassed)).map(a => a.id));
  const previous = new Map(assignments.map(a => [a.id, a.evidence?.completedAt]));
  const dispatched = new Map(assignments.map(a => [a.id, a.at]));
  const wanted = new Map<string, Set<string>>();
  for (const a of assignments) if ((!a.title || blocked.has(a.id) || recover.has(a.id)) && a.worker.startsWith('codex:')) {
    const thread = a.worker.slice(6);
    const keys = wanted.get(thread) ?? new Set(); keys.add(a.id); wanted.set(thread, keys);
  }
  if (!wanted.size) return names;
  const file = databasePath(home, await fs.readdir(home), 'thread_history');
  if (!file) return names;
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const hasTimes = db.prepare('PRAGMA table_info(thread_items)').all().some(c => c.name === 'created_at_ms');
    const query = db.prepare(`SELECT turn_id, rollout_ordinal, ${hasTimes ? 'created_at_ms' : 'NULL'} AS sentAt,
      json_extract(item_json, '$.clientId') AS client,
      json_extract(item_json, '$.content[0].text') GLOB '<send_user_message_question_reply>*</send_user_message_question_reply>' AS reply,
      substr(json_extract(item_json, '$.content[0].text'), 1, 4096) AS prompt
      FROM thread_items WHERE thread_id = ? AND item_type = 'userMessage'
      ORDER BY rollout_ordinal DESC LIMIT 128`);
    // Only the marked submission's own final answer can explain its recorded block.
    const answer = db.prepare(`SELECT substr(json_extract(item_json, '$.text'), 1, 720) AS text
      FROM thread_items WHERE thread_id = ?1 AND turn_id = ?2 AND rollout_ordinal > ?3
        AND rollout_ordinal < coalesce((SELECT min(rollout_ordinal) FROM thread_items
          WHERE thread_id = ?1 AND item_type = 'userMessage' AND rollout_ordinal > ?3), 9223372036854775807)
        AND item_type = 'agentMessage' AND json_extract(item_json, '$.phase') = 'final_answer'
      ORDER BY rollout_ordinal DESC LIMIT 1`);
    const hasTurns = recover.size && db.prepare('PRAGMA table_info(thread_turns)').all().some(c => c.name === 'final_agent_item_id');
    const final = hasTurns ? db.prepare(`SELECT t.started_at, t.completed_at, i.item_id, i.rollout_ordinal,
        substr(json_extract(i.item_json, '$.text'), 1, 8192) AS answer
      FROM thread_turns t JOIN thread_items i ON i.thread_id=t.thread_id AND i.turn_id=t.turn_id AND i.item_id=t.final_agent_item_id
      WHERE t.thread_id=?1 AND t.turn_id=?2 AND t.status='completed' AND i.item_type='agentMessage' AND i.rollout_ordinal>?3`) : null;
    const steps = final && db.prepare(`${OUTCOME_FIELDS} WHERE thread_id=? AND turn_id=? AND rollout_ordinal BETWEEN ? AND ?
      AND item_type IN ('commandExecution','fileChange','mcpToolCall','dynamicToolCall') ORDER BY rollout_ordinal DESC LIMIT ${OUTCOME_STEPS}`);
    // Inspect bounded command acknowledgements only for marked install steps.
    const commands = hasTimes && installs.size ? db.prepare(`SELECT created_at_ms AS at,
      substr(json_extract(item_json,'$.command'),1,4096) AS command,
      substr(json_extract(item_json,'$.aggregatedOutput'),1,4096) AS output
      FROM thread_items WHERE thread_id=? AND turn_id=? AND rollout_ordinal BETWEEN ? AND ?
      AND item_type='commandExecution' AND json_extract(item_json,'$.exitCode')=0
      AND json_extract(item_json,'$.status')='completed' ORDER BY rollout_ordinal LIMIT ${OUTCOME_STEPS + 1}`) : null;
    for (const [thread, keys] of wanted) {
      // Newest first, so every prompt between a candidate and its final is in
      // this bounded page. A duplicate marker makes the submission ambiguous.
      // Keep prompts and finals in the same snapshot if a turn finishes
      // while recovery is reading it.
      db.exec('BEGIN');
      const prompts = query.all(thread);
      const marked = new Map<string, typeof prompts[number] | null>();
      for (const row of prompts) {
        if (typeof row.prompt !== 'string') continue;
        const key = submissionKey(row.prompt);
        if (!key || !keys.has(key)) continue;
        marked.set(key, marked.has(key) ? null : row);
      }
      for (const [key, row] of marked) {
        if (!row || typeof row.prompt !== 'string') continue;
        const text = blocked.has(key) ? answer.get({ 1: thread, 2: row.turn_id!, 3: row.rollout_ordinal! })?.text : undefined;
        const outcome = typeof text === 'string' ? declaredOutcome(text) : null;
        const params = { 1: thread, 2: row.turn_id!, 3: row.rollout_ordinal! };
        const item = recover.has(key) && final ? final.get(params) : null;
        let evidence: AssignmentEvidence | undefined;
        if (item) {
          // A long-running turn may predate a marked steer. Prefer its own
          // message timestamp, falling back to second-resolution turn times.
          const since = dispatched.get(key)!;
          if (typeof row.sentAt === 'number' ? row.sentAt < since :
            typeof item.started_at !== 'number' || (item.started_at + 1) * 1000 <= since) continue;
          const intervening = prompts.filter(p => p.rollout_ordinal! > row.rollout_ordinal! && p.rollout_ordinal! < item.rollout_ordinal!);
          if (!intervening.every(p => p.turn_id === row.turn_id && (p.reply === 1 ||
            typeof p.client === 'string' && typeof p.prompt === 'string' && coordinationNote(p.client, p.prompt)))) continue;
        }
        // The live receipt uses the final message time. Codex indexes the end
        // of streaming in seconds, which can be later. Reject a reused marker.
        const recorded = previous.get(key);
        if (item && recorded !== undefined && (recorded < Number(item.started_at) * 1000
          || recorded >= (Number(item.completed_at) + 1) * 1000)) continue;
        if (item && steps && typeof item.answer === 'string' && typeof item.completed_at === 'number') {
          const history = steps.all(thread, row.turn_id!, row.rollout_ordinal!, item.rollout_ordinal!).reverse().map(outcomeStep);
          evidence = assignmentEvidence(item.answer, history, item.completed_at * 1000);
          if (evidence && commands && installs.has(key)) {
            const log = commands.all(thread, row.turn_id!, row.rollout_ordinal!, item.rollout_ordinal!);
            if (log.length <= OUTCOME_STEPS) {
              const activation = await historicalActivation(log.map(c => ({
                at: Number(c.at), command: String(c.command), output: String(c.output),
              })), artifactDir?.('codex:' + thread), evidence.completedAt);
              if (activation) evidence.activation = activation;
            }
          }
          if (evidence && await walkthroughPassed(artifactDir?.('codex:' + thread), String(item.item_id), item.answer,
            Number(item.started_at) * 1000, evidence.completedAt, evidence)) evidence.walkthroughPassed = true;
        }
        names.set(key, { title: operationTitle(row.prompt), ...(evidence && { evidence }), ...(outcome?.kind === 'blocked' && { reason: outcome.body.trim().slice(0, 240) }) });
      }
      db.exec('COMMIT');
      await new Promise<void>(resolve => setImmediate(resolve));
    }
  } finally { db.close(); }
  return names;
}

export function databasePath(home: string, files: string[], prefix: string): string | null {
  const pattern = new RegExp(`^${prefix}_(\\d+)\\.sqlite$`);
  const found = files.flatMap((file) => {
    const match = pattern.exec(file);
    return match ? [{ file, version: Number(match[1]) }] : [];
  }).sort((a, b) => b.version - a.version)[0];
  return found ? path.join(home, found.file) : null;
}

function readThreads(db: DatabaseSync, active: string[]): Thread[] {
  const columns = new Set(db.prepare('PRAGMA table_info(threads)').all().map((column) => column.name));
  const tables = new Set(db.prepare('SELECT name FROM sqlite_schema WHERE type = ?').all('table').map((table) => table.name));
  const name = columns.has('name') ? 'name' : 'NULL';
  const preview = columns.has('preview') ? 'preview' : columns.has('first_user_message') ? 'first_user_message' : 'title';
  const created = columns.has('created_at_ms') ? 'coalesce(created_at_ms, created_at * 1000)' : 'created_at * 1000';
  const updated = columns.has('updated_at_ms') ? 'coalesce(updated_at_ms, updated_at * 1000)' : 'updated_at * 1000';
  const model = columns.has('model') ? 'model' : 'NULL';
  const effort = columns.has('reasoning_effort') ? 'reasoning_effort' : 'NULL';
  const projectRoot = columns.has('project_id') && tables.has('project_roots')
    ? '(SELECT path FROM project_roots WHERE project_id = threads.project_id ORDER BY position LIMIT 1)'
    : 'NULL';
  const userThreads = columns.has('thread_source')
    ? "AND (thread_source IS NULL OR thread_source IN ('user', 'agent_created_thread'))"
    : '';
  const fields = `threads.id AS id, cwd, rollout_path AS rolloutPath, ${projectRoot} AS projectRoot,
           substr(${name}, 1, ${MAX_TEXT}) AS name, substr(title, 1, ${MAX_TEXT}) AS title,
           substr(${preview}, 1, ${MAX_TEXT}) AS preview,
           ${created} AS createdAt, ${updated} AS updatedAt, git_branch AS branch, ${model} AS model, ${effort} AS effort`;
  const visible = `archived = 0 AND source IN ('cli', 'vscode') AND (has_user_event = 1 OR ${preview} <> '') ${userThreads}`;
  const select = `SELECT ${fields} FROM threads WHERE ${visible}`;
  // Sorting on coalesce scans the entire thread archive every second. Walk Codex's time index
  // for the modern rows, merge any older second-resolution rows, then fetch just the winners.
  const indexed = columns.has('updated_at_ms') && db.prepare(
    "SELECT 1 FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'threads' AND name = 'idx_threads_updated_at_ms'",
  ).get();
  const latest = indexed ? `
    WITH newest AS (
      SELECT id, updated_at_ms AS stamp FROM threads INDEXED BY idx_threads_updated_at_ms
        WHERE updated_at_ms IS NOT NULL AND ${visible}
      UNION ALL
      SELECT id, updated_at * 1000 AS stamp FROM threads INDEXED BY idx_threads_updated_at_ms
        WHERE updated_at_ms IS NULL AND ${visible}
      ORDER BY stamp DESC, id DESC LIMIT ?
    )
    SELECT ${fields} FROM threads WHERE id IN (SELECT id FROM newest) ORDER BY updatedAt DESC, id DESC`
    : `${select} ORDER BY updatedAt DESC, id DESC LIMIT ?`;
  const recent = db.prepare(latest).all(THREAD_LIMIT) as unknown as Thread[];
  const missing = active.filter(id => !recent.some(t => t.id === id));
  if (!missing.length) return recent;
  // Drive the lookup from the short id list. SQLite otherwise favors scanning the
  // archive's visibility index before testing membership.
  const extra = db.prepare(`SELECT ${fields} FROM json_each(?) ids CROSS JOIN threads
    WHERE threads.id = ids.value AND ${visible}`).all(JSON.stringify(missing)) as unknown as Thread[];
  return recent.concat(extra);
}

/** Completions from before the log was installed or while the app was closed, including
    previous turns of a chat that is already working on something else. */
export async function recentCodexCompletions(home: string, limit: number): Promise<ActivityEntry[]> {
  const files = await fs.readdir(home).catch(() => []);
  const stateFile = databasePath(home, files, 'state');
  const historyFile = databasePath(home, files, 'thread_history');
  if (!stateFile || !historyFile) return [];
  const state = new DatabaseSync(stateFile, { readOnly: true });
  let threads: Thread[];
  try { threads = readThreads(state, []); } finally { state.close(); }
  const byId = new Map(threads.map(t => [t.id, t]));
  const db = new DatabaseSync(historyFile, { readOnly: true });
  try {
    const rows = db.prepare(`SELECT thread_id, completed_at FROM thread_turns
      WHERE thread_id IN (SELECT value FROM json_each(?)) AND status = 'completed' AND completed_at > 0
      ORDER BY completed_at DESC, thread_id, rollout_ordinal DESC LIMIT ?`).all(JSON.stringify([...byId.keys()]), limit);
    return rows.map(row => {
      const t = byId.get(String(row.thread_id))!;
      const at = Number(row.completed_at) * 1000;
      return { sessionId: `codex:${t.id}`, kind: 'reply', name: threadTitle(t).slice(0, 240),
        folder: folderOf(t.projectRoot || t.cwd), at, sourceAt: at };
    });
  } finally { db.close(); }
}

function historyReader(db: DatabaseSync): (id: string) => History | null {
  const turnColumns = new Set(db.prepare('PRAGMA table_info(thread_turns)').all().map((column) => column.name));
  const errorColumn = turnColumns.has('error_json') ? 'CASE WHEN json_valid(error_json) THEN error_json END' : 'NULL';
  const latest = db.prepare(`
    SELECT status, ${turnColumns.has('turn_id') ? 'turn_id' : 'NULL'} AS turnId,
           started_at AS startedAt, completed_at AS completedAt, ${errorColumn} AS error
    FROM thread_turns WHERE thread_id = ? ORDER BY rollout_ordinal DESC LIMIT 1
  `);
  const itemColumns = db.prepare('PRAGMA table_info(thread_items)').all();
  const promptTime = itemColumns.some(c => c.name === 'created_at_ms') ? 'created_at_ms' : 'NULL';
  const prompt = db.prepare(`
    WITH last_message AS (
      SELECT item_json, ${promptTime} AS at FROM thread_items WHERE thread_id = ? AND item_type = 'userMessage'
      ORDER BY rollout_ordinal DESC LIMIT 1
    )
    SELECT at, (SELECT substr(group_concat(json_extract(part.value, '$.text'), char(10)), 1, ${MAX_TEXT})
                FROM json_each(last_message.item_json, '$.content') AS part
                WHERE json_extract(part.value, '$.type') = 'text') AS message
    FROM last_message
  `);
  const answer = db.prepare(`
    SELECT substr(json_extract(item_json, '$.text'), 1, ${MAX_TEXT}) AS message
    FROM thread_items WHERE thread_id = ? AND item_type = 'agentMessage'
      AND coalesce(json_extract(item_json, '$.phase'), 'final_answer') = 'final_answer'
    ORDER BY rollout_ordinal DESC LIMIT 1
  `);
  const commentary = db.prepare(`
    SELECT substr(json_extract(item_json, '$.text'), 1, ${MAX_TEXT}) AS message
    FROM thread_items WHERE thread_id = ?1 AND item_type = 'agentMessage' AND json_extract(item_json, '$.phase') = 'commentary'
      AND rollout_ordinal > coalesce((SELECT max(rollout_ordinal) FROM thread_items WHERE thread_id = ?1 AND item_type = 'userMessage'), -1)
    ORDER BY rollout_ordinal DESC LIMIT 1
  `);
  const question = db.prepare(`
    SELECT json_extract(item_json, '$.questions') AS questions
    FROM thread_items WHERE thread_id = ?1 AND item_type = 'agentMessage'
      AND json_array_length(item_json, '$.questions') > 0
      AND rollout_ordinal > coalesce((SELECT max(rollout_ordinal) FROM thread_items
        WHERE thread_id = ?1 AND item_type = 'userMessage'), -1)
    ORDER BY rollout_ordinal DESC LIMIT 1
  `);
  // Only a reply envelope needs the earlier question group. Ordinary prompts keep the cheap latest-row lookup.
  const questionGroup = db.prepare(`
    SELECT json_extract(item_json, '$.id') AS id, json_extract(item_json, '$.questions') AS questions,
      CASE WHEN item_type = 'userMessage' THEN json_extract(item_json, '$.content[0].text') END AS reply
    FROM thread_items WHERE thread_id = ?1 AND (
      item_type = 'userMessage' OR (item_type = 'agentMessage' AND json_array_length(item_json, '$.questions') > 0))
      AND rollout_ordinal > coalesce((SELECT max(rollout_ordinal) FROM thread_items WHERE thread_id = ?1 AND item_type = 'userMessage'
        AND coalesce(json_extract(item_json, '$.content[0].text'), '') NOT GLOB '<send_user_message_question_reply>*'), -1)
    ORDER BY rollout_ordinal
  `);
  // Project just the short tool metadata. A file change's diff or a command's output can be large.
  const steps = db.prepare(`
    SELECT item_type AS type, json_extract(item_json, '$.status') AS status,
           substr(json_extract(item_json, '$.command'), 1, 240) AS command,
           substr(json_extract(item_json, '$.changes[0].path'), 1, 500) AS file,
           coalesce(json_extract(item_json, '$.appContext.actionName'), json_extract(item_json, '$.tool')) AS tool,
           json_extract(item_json, '$.durationMs') AS durationMs
    FROM thread_items WHERE thread_id = ?1 AND item_type IN ('commandExecution', 'fileChange', 'mcpToolCall', 'dynamicToolCall', 'collabAgentToolCall')
      AND rollout_ordinal > coalesce((SELECT max(rollout_ordinal) FROM thread_items
        WHERE thread_id = ?1 AND item_type = 'userMessage'), -1)
    ORDER BY rollout_ordinal DESC LIMIT 2
  `);
  // The latest turn's final answer and every step of it, for what the turn amounts to.
  const turnAnswer = db.prepare(`
    SELECT substr(json_extract(item_json, '$.text'), 1, ${MAX_TEXT}) AS message
    FROM thread_items WHERE thread_id = ?1 AND item_type = 'agentMessage'
      AND coalesce(json_extract(item_json, '$.phase'), 'final_answer') = 'final_answer'
      AND rollout_ordinal > coalesce((SELECT max(rollout_ordinal) FROM thread_items WHERE thread_id = ?1 AND item_type = 'userMessage'), -1)
    ORDER BY rollout_ordinal DESC LIMIT 1
  `);
  const turnSteps = db.prepare(`
    ${OUTCOME_FIELDS} WHERE thread_id = ?1 AND item_type IN ('commandExecution', 'fileChange', 'mcpToolCall', 'dynamicToolCall')
      AND rollout_ordinal > coalesce((SELECT max(rollout_ordinal) FROM thread_items WHERE thread_id = ?1 AND item_type = 'userMessage'), -1)
    ORDER BY rollout_ordinal ASC LIMIT ${OUTCOME_STEPS}
  `);
  const finishedOf = (id: string): { outcome?: Outcome; openQuestion?: string } => {
    const answered = text(turnAnswer.get(id)?.message);
    if (answered === null) return {};
    const asked = openQuestion(answered);
    const outcome = outcomeOf(id, answered);
    return { ...(outcome ? { outcome } : {}), ...(asked ? { openQuestion: asked } : {}) };
  };
  const outcomeOf = (id: string, answered: string): Outcome | null => {
    const steps = turnSteps.all(id).map(outcomeStep);
    return turnOutcome(answered, steps);
  };
  return (id) => {
    const row = latest.get(id) as (Pick<History, 'status' | 'turnId' | 'startedAt' | 'completedAt'> & { error: string | null }) | undefined;
    if (row === undefined) return null;
    const { error, ...turn } = row;
    const last = prompt.get(id);
    const asked = question.get(id)?.questions;
    let pendingQuestion = typeof asked === 'string' ? questionOf(JSON.parse(asked)) : null;
    let lastPrompt = said(last?.message);
    if (typeof last?.message === 'string' && last.message.startsWith('<send_user_message_question_reply>')) {
      const pending = new Map<string, string>();
      for (const row of questionGroup.iterate(id)) {
        if (typeof row.reply === 'string') lastPrompt = said(applyQuestionMessage(pending, row.reply));
        else if (typeof row.questions === 'string') collectQuestions(pending, row.id, JSON.parse(row.questions));
      }
      pendingQuestion = pending.values().next().value ?? null;
    }
    return {
      ...turn,
      interruption: turn.status === 'failed'
        ? codexFailure(error === null ? null : JSON.parse(error), (turn.completedAt ?? turn.startedAt ?? 0) * 1000) : null,
      commentary: turn.status === 'inProgress' ? text(commentary.get(id)?.message) : null,
      recentSteps: turn.status !== 'inProgress' ? [] : steps.all(id).reverse().flatMap((row): RunStep[] => {
        const status = row.status === 'completed' ? 'done' : row.status === 'inProgress' ? 'running'
          : row.status === 'failed' || row.status === 'declined' ? 'failed' : null;
        if (!status) return [];
        const kind = row.type === 'fileChange' ? 'edit' : row.type === 'commandExecution' ? 'command' : 'tool';
        const label = kind === 'edit' ? `Edit ${path.basename(text(row.file) ?? '')}`
          : kind === 'command' ? unwrapShell(text(row.command) ?? 'Shell command') : text(row.tool) ?? 'Tool call';
        return [{ kind, ...(kind === 'edit' && text(row.file) ? { path: text(row.file)! } : {}), label: label.trim().replace(/\s+/g, ' ').slice(0, 160), status,
          ...(typeof row.durationMs === 'number' && row.durationMs >= 0 ? { durationMs: row.durationMs } : {}) }];
      }),
      ...(typeof last?.at === 'number' && last.at > 0 ? { lastPromptAt: last.at } : {}),
      lastPrompt, lastAnswer: answered(answer.get(id)?.message),
      question: pendingQuestion,
      ...(turn.status === 'inProgress' ? {} : finishedOf(id)),
    };
  };
}

async function rolloutHistory(file: string): Promise<History | null> {
  const history: History = { status: '', startedAt: null, completedAt: null, lastPrompt: null, lastAnswer: null, question: null };
  const pending = new Map<string, string>();
  for (const line of (await readWindow(file)).split('\n')) {
    const record = parseRecord(line);
    if (record?.type !== 'event_msg' || record.payload == null) continue;
    const event = record.payload;
    const at = typeof record.timestamp === 'string' ? Date.parse(record.timestamp) / 1000 : NaN;
    const timestamp = Number.isFinite(at) ? at : null;
    switch (event.type) {
      case 'task_started':
        history.status = 'inProgress';
        history.turnId = text(event.turn_id);
        history.interruption = null;
        history.commentary = null;
        history.startedAt = timestamp;
        history.completedAt = null;
        break;
      case 'task_complete':
      case 'turn_aborted':
        if (history.startedAt !== null && history.turnId && event.turn_id && event.turn_id !== history.turnId) break;
        history.status = event.type === 'task_complete' ? (history.interruption ? 'failed' : 'completed') : 'interrupted';
        history.turnId = text(event.turn_id) ?? history.turnId;
        // An abort is left alone: it is as likely the owner's own Stop.
        if (event.type === 'turn_aborted') history.interruption = null;
        history.completedAt = timestamp;
        history.lastAnswer = text(event.last_agent_message) ?? history.lastAnswer;
        break;
      case 'error':
        // The error a turn failed on (a usage limit, say): task_complete or nothing follows.
        history.interruption = codexFailure({ message: event.message, codexErrorInfo: event.codex_error_info }, (timestamp ?? 0) * 1000);
        break;
      case 'user_message':
        if (timestamp !== null) history.lastPromptAt = timestamp * 1000;
        history.lastPrompt = said(applyQuestionMessage(pending, text(event.message) ?? ''));
        break;
      case 'item_completed': {
        const item = event.item as Record<string, unknown> | null | undefined;
        if (!item) break;
        const content = Array.isArray(item.content) ? item.content.flatMap(part => typeof part?.text === 'string' ? [part.text] : []).join('\n') : '';
        if (item.type === 'UserMessage') {
          if (timestamp !== null) history.lastPromptAt = timestamp * 1000;
          history.lastPrompt = said(applyQuestionMessage(pending, content)) ?? history.lastPrompt;
        } else if (item.type === 'AgentMessage') {
          if (item.phase === 'commentary') history.commentary = text(content);
          else history.lastAnswer = text(content) ?? history.lastAnswer;
          collectQuestions(pending, item.id, item.questions);
        }
        break;
      }
      case 'agent_message':
        if (event.phase === 'commentary') history.commentary = text(event.message);
        else history.lastAnswer = text(event.message) ?? history.lastAnswer;
        break;
    }
  }
  // Its steps are not read here: only an Outcome line the answer declares, never "verified".
  const outcome = history.status === 'completed' ? turnOutcome(history.lastAnswer, null) : null;
  if (outcome) history.outcome = outcome;
  history.openQuestion = history.status === 'completed' ? openQuestion(history.lastAnswer) : null;
  history.question = pending.values().next().value ?? null;
  history.lastAnswer = answered(history.lastAnswer);
  return history.status || history.lastPrompt || history.lastAnswer ? history : null;
}

function parseRecord(line: string): { type?: unknown; timestamp?: unknown; payload?: Record<string, unknown> } | null {
  try {
    return JSON.parse(line);
  } catch {
    return null; // A partially written line will be read again after the file changes.
  }
}

/** Match provider events to their turn before using the rollout to advance a lagging index.
 * Older indexes have only a whole-second start time; a terminal event on its own has no identity there. */
function reconcileHistory(index: History | null, tail: History | null, tracked?: string): History | null {
  if (!index || !tail?.status) return index ?? tail;
  const sameStart = tail.startedAt != null && Math.floor(tail.startedAt) === index.startedAt;
  const sameTurn = index.turnId && tail.turnId ? index.turnId === tail.turnId : sameStart;
  if (sameTurn) {
    const identified = index.turnId || !tail.turnId ? index : { ...index, turnId: tail.turnId };
    if (index.status === 'completed' || index.status === 'failed' || tail.completedAt == null) return identified;
  } else {
    const knownStart = tracked && tail.turnId === tracked && index.turnId !== tracked;
    const indexedAt = index.completedAt ?? index.startedAt;
    const newerStart = tail.startedAt != null && indexedAt != null && tail.startedAt >= indexedAt + 1;
    if (!knownStart && !newerStart) return index;
  }
  const { outcome: previousOutcome, openQuestion: previousQuestion, ...indexed } = index;
  return { ...indexed, ...tail, lastPrompt: tail.lastPrompt ?? index.lastPrompt, lastAnswer: tail.lastAnswer ?? index.lastAnswer };
}

export class CodexReader {
  private readonly rollouts = new Map<string, { mtime: number; history: History | null }>();

  private historyIdentity = '';
  private histories = new Map<string, { ordinal: number; offset: number; at: number; value: History | null }>();

  private activeIndex: { file: string; at: number; ids: string[] } | null = null;

  constructor(private readonly home: string, private readonly ledger?: CodexTurnLedger) {}

  async read(now: number): Promise<SessionView[]> {
    let files: string[];
    try {
      files = await fs.readdir(this.home);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw err;
    }
    const stateFile = databasePath(this.home, files, 'state');
    if (stateFile === null) return [];
    const historyFile = databasePath(this.home, files, 'thread_history');
    const identity = historyFile && await fs.stat(historyFile, { bigint: true });
    const key = identity ? `${historyFile}:${identity.dev}:${identity.ino}:${identity.birthtimeNs}` : '';
    if (key !== this.historyIdentity) {
      this.histories.clear();
      this.activeIndex = null;
      this.historyIdentity = key;
    }
    const historyDb = historyFile === null ? null : new DatabaseSync(historyFile, { readOnly: true });
    try {
      // The history limit is for idle cards. A long-running turn may have started before
      // dozens of newer sessions and still be writing its rollout.
      if (historyDb && historyFile && (!this.activeIndex || this.activeIndex.file !== historyFile || now - this.activeIndex.at >= 30_000)) {
        const active = historyDb.prepare(`SELECT thread_id FROM thread_turns t WHERE status = 'inProgress'
          AND NOT EXISTS (SELECT 1 FROM thread_turns newer WHERE newer.thread_id=t.thread_id AND newer.rollout_ordinal>t.rollout_ordinal)`).all();
        this.activeIndex = { file: historyFile, at: now, ids: active.map(row => String(row.thread_id)) };
      }
      const receipts = this.ledger?.turns() ?? new Map<string, string>();
      if (receipts.size) await this.ledger?.refreshWorkers(now);
      const stateDb = new DatabaseSync(stateFile, { readOnly: true });
      let threads: Thread[];
      try { threads = readThreads(stateDb, [...new Set([...(this.activeIndex?.ids ?? []), ...receipts.keys()])]); }
      finally { stateDb.close(); }
      // Newer Codex archives record how far each thread has been projected into SQLite.
      // A write to one conversation should not reparse every other conversation's JSON.
      const columns = historyDb?.prepare('PRAGMA table_info(thread_history_projection_state)').all().map(row => row.name);
      const progress = ['thread_id', 'next_rollout_ordinal', 'next_rollout_byte_offset'].every(c => columns?.includes(c))
        ? historyDb!.prepare('SELECT next_rollout_ordinal AS ordinal, next_rollout_byte_offset AS offset FROM thread_history_projection_state WHERE thread_id = ?') : null;
      // Codex can finish a turn in place before advancing its projection cursor.
      const currentStatus = historyDb?.prepare('SELECT status FROM thread_turns WHERE thread_id = ? ORDER BY rollout_ordinal DESC LIMIT 1');
      const readHistory = historyDb === null ? () => null : historyReader(historyDb);
      const retained = new Set(threads.map(t => t.id));
      for (const id of this.histories.keys()) if (!retained.has(id)) this.histories.delete(id);
      const history = (id: string): History | null => {
        const mark = progress?.get(id);
        if (!mark) { this.histories.delete(id); return readHistory(id); }
        const ordinal = Number(mark.ordinal), offset = Number(mark.offset);
        const cached = this.histories.get(id);
        if (cached && cached.ordinal === ordinal && cached.offset === offset && now >= cached.at && now - cached.at < 30_000 &&
          (cached.value?.status !== 'inProgress' || currentStatus?.get(id)?.status === 'inProgress')) return cached.value;
        const value = readHistory(id);
        this.histories.set(id, { ordinal, offset, at: now, value });
        return value;
      };
      const rolloutPaths = new Set(threads.map((thread) => thread.rolloutPath));
      for (const file of this.rollouts.keys()) if (!rolloutPaths.has(file)) this.rollouts.delete(file);
      const views = await Promise.all(threads.map((thread) => this.toView(thread, history(thread.id), now, receipts.get(thread.id))));
      return views.filter((view, i) => i < THREAD_LIMIT || view.state === 'working' || view.state === 'needs_you' || !!view.interruption);
    } finally {
      historyDb?.close();
    }
  }

  private async toView(thread: Thread, stored: History | null, now: number, tracked: string | undefined): Promise<SessionView> {
    let history = stored;
    let lastWrite = thread.updatedAt;
    if (thread.rolloutPath !== '' && (!stored || tracked || stored.status === 'inProgress' || now - thread.updatedAt <= ACTIVE_WINDOW_MS)) {
      try {
        const { mtimeMs } = await fs.stat(thread.rolloutPath);
        // Renaming or reopening the thread can touch its metadata after the provider stopped.
        lastWrite = Math.max((stored?.startedAt ?? 0) * 1000, mtimeMs);
        const indexedAt = (stored?.completedAt ?? stored?.startedAt ?? 0) * 1000;
        // A terminal record is still evidence after the activity window (including on relaunch).
        const openIndex = stored?.status === 'inProgress' && mtimeMs >= indexedAt;
        const recentWrite = now - mtimeMs <= ACTIVE_WINDOW_MS && mtimeMs > indexedAt + 1000;
        if (!stored || tracked || openIndex || recentWrite) {
          let cached = this.rollouts.get(thread.rolloutPath);
          if (cached?.mtime !== mtimeMs) {
            cached = { mtime: mtimeMs, history: await rolloutHistory(thread.rolloutPath) };
            this.rollouts.set(thread.rolloutPath, cached);
          }
          history = reconcileHistory(stored, cached.history, tracked);
        }
      } catch {
        // A rollout can be moved or pruned while its index row still exists.
      }
    }
    const receipt = tracked ? this.ledger?.reconcile(thread.id, history?.turnId, history?.status ?? '', history?.startedAt, history?.completedAt != null ? history.completedAt * 1000 : now) : undefined;
    const working = !receipt?.hydrating && !receipt?.loss && history?.status === 'inProgress' && (receipt?.live || now - lastWrite <= ACTIVE_WINDOW_MS);
    // Codex's own question, or one its finished answer puts to the owner as its own block: either
    // waits on them until they send a message.
    const asking = !receipt?.hydrating && !receipt?.loss && history != null && history.status !== 'failed' && history.status !== 'interrupted'
      && (history.question != null || (history.status === 'completed' && !!history.openQuestion));
    const state = receipt?.hydrating ? 'unknown' : asking ? 'needs_you' : working ? 'working' : history?.status === 'inProgress' ? 'unknown' : 'idle';
    const at = working ? history?.startedAt : history?.completedAt;
    // An external worker can be quiet for a long time; a stale file alone says nothing about its process.
    const interruption = receipt?.hydrating ? undefined : receipt?.loss ?? history?.interruption;
    return {
      id: `codex:${thread.id}`,
      provider: 'codex',
      hostId: thread.id,
      name: threadTitle(thread),
      cwd: thread.cwd,
      folder: folderOf(thread.projectRoot || thread.cwd),
      state,
      need: asking ? 'question' : null,
      ...(asking && history?.question == null ? { askedInAnswer: true as const } : {}),
      activity: asking ? history?.question || history?.openQuestion || 'Has a question' : working ? history?.commentary ?? null : null,
      ...(history?.status === 'inProgress' && history.recentSteps?.length ? { recentSteps: history.recentSteps } : {}),
      ...(interruption ? { interruption } : {}),
      rawStatus: history?.status ?? '',
      ...(history?.status === 'interrupted' && !receipt?.loss && !receipt?.hydrating ? { stopped: true as const } : {}),
      ...(history?.turnId ? { providerTurnId: history.turnId } : {}),
      stateSince: at == null ? thread.updatedAt : at * 1000,
      startedAt: thread.createdAt,
      branch: thread.branch === 'HEAD' ? null : thread.branch,
      model: thread.model,
      ...(thread.effort ? { effort: thread.effort } : {}),
      ...(history?.lastPromptAt ? { lastPromptAt: history.lastPromptAt } : {}),
      lastPrompt: history?.lastPrompt ?? said(thread.preview),
      lastAnswer: history?.lastAnswer ?? null,
      ...(history?.outcome && !working ? { outcome: history.outcome } : {}),
      subagents: [],
      // The store decides who holds it.
      owner: 'nobody',
      ownerNote: null,
      host: null,
    };
  }
}
