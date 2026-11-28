// The canvas agent's chat updates as AG-UI run events (docs/agui.md): a turn is a run, a reply a
// text message, a tool call a tool call with its result. One translator per conversation (the
// AG-UI thread); it remembers what it has started, so each START has its END.
import { EventType } from '@ag-ui/core';
import type { ChatItem, ChatState, ChatUpdate } from '../../shared/chat.ts';
import type { AguiEvent } from '../../shared/agui/events.ts';

/** How much of a tool's output a TOOL_CALL_RESULT carries. */
const MAX_RESULT = 4000;

export interface ChatTranslator {
  (u: ChatUpdate): AguiEvent[];
  /** The run in progress, if any. */
  readonly runId: string | null;
}

export function createChatTranslator(threadId: string, opts: { now?: () => number; newId?: () => string } = {}): ChatTranslator {
  const now = opts.now ?? Date.now;
  let n = 0;
  const newId = opts.newId ?? (() => `run-${threadId}-${now().toString(36)}-${++n}`);
  let runId: string | null = null;
  /** Messages started and not ended, with the text sent so far. */
  const open = new Map<string, string>();
  /** Tool calls started, with whether their result went out. */
  const tools = new Map<string, { ended: boolean; result: boolean }>();
  let lastMessage: string | null = null;

  const ev = (type: EventType, fields: Record<string, unknown>): AguiEvent => ({ type, timestamp: now(), ...fields }) as AguiEvent;

  function startRun(out: AguiEvent[]): void {
    if (runId !== null) return;
    runId = newId();
    out.push(ev(EventType.RUN_STARTED, { threadId, runId }));
  }

  function endRun(out: AguiEvent[], error: string | null): void {
    if (runId === null) return;
    for (const [id] of open) out.push(ev(EventType.TEXT_MESSAGE_END, { messageId: id }));
    open.clear();
    for (const [id, t] of tools) if (!t.ended) out.push(ev(EventType.TOOL_CALL_END, { toolCallId: id }));
    tools.clear();
    out.push(error === null
      ? ev(EventType.RUN_FINISHED, { threadId, runId })
      : ev(EventType.RUN_ERROR, { message: error }));
    runId = null;
  }

  function item(out: AguiEvent[], it: ChatItem): void {
    if (it.kind === 'assistant' && !it.commentary) {
      startRun(out);
      const sent = open.get(it.id);
      if (sent === undefined && lastMessage === it.id && !it.streaming) return; // already ended
      if (sent === undefined) {
        out.push(ev(EventType.TEXT_MESSAGE_START, { messageId: it.id, role: 'assistant' }));
        open.set(it.id, '');
      }
      const before = open.get(it.id) ?? '';
      // A reply only grows while it streams; a replaced text is sent as what is new past the old.
      const delta = it.text.startsWith(before) ? it.text.slice(before.length) : it.text;
      if (delta) out.push(ev(EventType.TEXT_MESSAGE_CONTENT, { messageId: it.id, delta }));
      open.set(it.id, it.text);
      lastMessage = it.id;
      if (!it.streaming) {
        out.push(ev(EventType.TEXT_MESSAGE_END, { messageId: it.id }));
        open.delete(it.id);
      }
      return;
    }
    if (it.kind === 'tool') {
      startRun(out);
      let t = tools.get(it.id);
      if (!t) {
        t = { ended: false, result: false };
        tools.set(it.id, t);
        out.push(ev(EventType.TOOL_CALL_START, { toolCallId: it.id, toolCallName: toolName(it.name), ...(lastMessage ? { parentMessageId: lastMessage } : {}) }));
        if (it.target) out.push(ev(EventType.TOOL_CALL_ARGS, { toolCallId: it.id, delta: it.target }));
      }
      if (it.status !== 'running' && it.status !== 'waiting' && !t.ended) {
        t.ended = true;
        out.push(ev(EventType.TOOL_CALL_END, { toolCallId: it.id }));
      }
      if (t.ended && !t.result && (it.status === 'done' || it.status === 'failed' || it.status === 'denied')) {
        t.result = true;
        const text = it.output ?? (it.status === 'done' ? '' : it.status);
        out.push(ev(EventType.TOOL_CALL_RESULT, {
          messageId: `${it.id}-result`, toolCallId: it.id, role: 'tool',
          content: text.length > MAX_RESULT ? `${text.slice(0, MAX_RESULT)}…` : text,
          ...(it.status !== 'done' ? { metadata: { status: it.status } } : {}),
        }));
      }
      return;
    }
    if (it.kind === 'notice' && it.level === 'error' && runId !== null) endRun(out, it.text);
  }

  const translate = ((u: ChatUpdate): AguiEvent[] => {
    const out: AguiEvent[] = [];
    switch (u.op) {
      case 'reset':
        // A fresh state: a run in progress carries on; nothing already shown is replayed.
        for (const it of u.state.items) if (it.kind === 'assistant') lastMessage = it.id;
        if (u.state.turn === 'running') startRun(out); else endRun(out, null);
        break;
      case 'upsert':
        item(out, u.item);
        break;
      case 'append':
        if (u.field === 'text' && open.has(u.id)) {
          open.set(u.id, open.get(u.id)! + u.chunk);
          out.push(ev(EventType.TEXT_MESSAGE_CONTENT, { messageId: u.id, delta: u.chunk }));
        }
        break;
      case 'meta':
        if (u.patch.turn === 'running') startRun(out);
        else if (u.patch.turn === 'idle') endRun(out, null);
        break;
      case 'older':
        break;
    }
    return out;
  }) as ChatTranslator;
  Object.defineProperty(translate, 'runId', { get: () => runId });
  return translate;
}

/** The canvas tool's own name (`mcp__canvas__point_at` and `canvas/point_at` are `point_at`). */
export function toolName(name: string): string {
  const m = /^mcp__canvas__(.+)$/.exec(name) ?? /^canvas\/(.+)$/.exec(name);
  return m ? m[1]! : name;
}

/** A chat state's turn as events, for a page that subscribes mid-run. */
export function runningFrom(state: ChatState): boolean {
  return state.turn === 'running';
}
