// Whether a turn handed its work to other sessions, and to which. One rule for the chat's closing
// divider ("Delegated in 12s", with a chip per session the work went to) and for the session's
// state (shared/attention.ts: a delegated turn is not "Answered"; it is done, nothing to check).
//
// Handing work off: the canvas agent's start_task, send_to_session and link_sessions (a prompt
// queued for another session), and a project orchestrator's create_chat and continue_chat. Not:
// stop_session / stop_chat and cancel_queued (they take work back), unlink_sessions and
// set_max_running (they change how queued work waits), name_chat. A call that failed or was
// denied handed nothing over. Pure, no `node:` imports.

/** Where a turn's work went: a session by id (null when it does not exist yet: a task or chat
    queued to start later) and its name, as the call's result gave it. */
export interface Handoff { id: string | null; name: string | null }

const HANDOFF = new Set(['start_task', 'send_to_session', 'link_sessions', 'create_chat', 'continue_chat']);

/** A tool's own name, from the provider's form of it: Claude's `mcp__canvas__send_to_session`,
    Codex's `canvas/send_to_session`, or the bare name. */
export function toolName(name: string | null | undefined): string {
  if (typeof name !== 'string') return '';
  if (name.startsWith('mcp__')) { const at = name.indexOf('__', 5); return at < 0 ? name : name.slice(at + 2); }
  return name.replace(/^[\w-]+\//, '');
}

export const isHandoffTool = (name: string | null | undefined): boolean => HANDOFF.has(toolName(name));

/** A handoff call's target argument: the session (`id`, or `to` for link_sessions), else a new
    chat's `title`. The chat shows it as the call's target, so both readers find the same one. */
export function handoffTarget(input: unknown): string {
  if (typeof input !== 'object' || input === null) return '';
  const i = input as Record<string, unknown>;
  for (const key of ['id', 'to', 'title']) if (typeof i[key] === 'string' && (i[key] as string).trim() !== '') return (i[key] as string).trim();
  return '';
}

/** One call as both readers see it: its name, its first string argument (the session id for
    send_to_session, continue_chat and link_sessions; the title for create_chat), its result. */
export interface HandoffCall { name: string; target: string; output: string | null; failed: boolean }

const firstMatch = (text: string, patterns: RegExp[]): string | null => {
  for (const re of patterns) { const m = re.exec(text); if (m?.[1]) return m[1].trim(); }
  return null;
};
/** The name a control tool's result gives the session ("Sent to Fix login (…)"). */
const SENT_NAME = [/\bSent to (.+?) \(/, /\bSent into (.+?)'s running turn/, /\bQueued for (.+?) \(/, /^(.+?) now waits for /, /\bQueued the prompt for (.+?) \(run/];

/** Where one call handed work, or null when it handed nothing (another tool, or it failed). */
export function handoffOf(call: HandoffCall): Handoff | null {
  const tool = toolName(call.name);
  if (!HANDOFF.has(tool) || call.failed) return null;
  // A capped safety choice appends an explanation after the normal result.
  // A plan step's link note (server/plans/tools.ts) follows on a line of its own.
  const out = (call.output ?? '').split('\n', 1)[0]!.split(' It starts in Auto, not Turbo:', 1)[0]!.trim();
  const target = call.target.trim();
  switch (tool) {
    case 'start_task':
      // "…to the project orchestrator for /path. Its chat id is <id>." Queued with `after`: no chat yet.
      return { id: /\bchat id is (\S+?)\.?$/m.exec(out)?.[1] ?? null, name: 'Project orchestrator' };
    case 'create_chat':
      // A bare id when it started; "Planned "…" as …" when it waits for others.
      return { id: /^\S+$/.test(out) && !out.endsWith('.') ? out : null, name: target || null };
    default:
      // send_to_session, continue_chat (id first) and link_sessions (`to` first).
      return { id: target || null, name: firstMatch(out, SENT_NAME) };
  }
}

/** Every session a turn handed work to, in order, each once. */
export function handoffsOf(calls: readonly HandoffCall[]): Handoff[] {
  const seen = new Set<string>();
  const list: Handoff[] = [];
  for (const call of calls) {
    const h = handoffOf(call);
    if (!h) continue;
    const key = h.id ?? `name:${h.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    list.push(h);
  }
  return list;
}
