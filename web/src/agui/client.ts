// The page's AG-UI client (docs/agui.md): it reads the canvas agent's event stream, keeps the
// shared UI state (STATE_SNAPSHOT, then STATE_DELTA patches), follows the agent's runs (messages
// and tool calls as they stream), and hands main's requests to whoever does them on screen.
import { EventType, type JsonPatchOperation } from '@ag-ui/core';
import { CUSTOM, type AguiBridge, type AguiEvent, type UiAnswer, type UiRequest } from '../../../shared/agui/events.ts';
import { applyPatch, diffState, EMPTY_UI_STATE, type UiState } from '../../../shared/agui/uiState.ts';

export interface RunView {
  running: boolean;
  runId: string | null;
  /** The reply streaming now, as text so far. */
  text: string;
  /** Tool calls of the run, in order: name, args so far, result once in. */
  tools: { id: string; name: string; args: string; result: string | null }[];
  error: string | null;
}

export interface ToolRan { name: string; args: Record<string, unknown>; ok: boolean; text: string }

export interface AguiClient {
  state(): UiState;
  run(): RunView;
  subscribe(l: () => void): () => void;
  /** The page shows this now: the difference from the last report goes to main. */
  report(next: UiState): void;
  /** Who does main's requests (the UiController). */
  onRequest(h: ((r: UiRequest) => Promise<UiAnswer>) | null): void;
  onTool(l: (t: ToolRan) => void): () => void;
  /** The page's own request (a widget's button): done as main's would be. */
  perform(action: UiRequest['action'], args: Record<string, unknown>): Promise<UiAnswer>;
  /** Every event, for the record and tests. */
  onEvent(l: (e: AguiEvent) => void): () => void;
  /** Apply an event (the bridge's, or a test's). */
  receive(e: AguiEvent): void;
  dispose(): void;
}

const IDLE_RUN: RunView = { running: false, runId: null, text: '', tools: [], error: null };

export function createAguiClient(bridge: AguiBridge | null): AguiClient {
  let state: UiState = EMPTY_UI_STATE;
  /** What main's mirror holds of the page's own parts (widgets and the agent's patches aside). */
  let reported: UiState = EMPTY_UI_STATE;
  let run: RunView = IDLE_RUN;
  const listeners = new Set<() => void>();
  const toolListeners = new Set<(t: ToolRan) => void>();
  const eventListeners = new Set<(e: AguiEvent) => void>();
  let handler: ((r: UiRequest) => Promise<UiAnswer>) | null = null;
  const queued: UiRequest[] = [];
  const changed = () => listeners.forEach((l) => l());

  function serve(r: UiRequest): void {
    if (!handler) { queued.push(r); return; }
    void handler(r).catch((e: unknown) => ({ text: e instanceof Error ? e.message : String(e), isError: true }))
      .then((a) => bridge?.answer(r.id, a));
  }

  function receive(e: AguiEvent): void {
    eventListeners.forEach((l) => l(e));
    switch (e.type) {
      case EventType.STATE_SNAPSHOT: {
        const snap = e.snapshot as UiState | undefined;
        if (snap && snap.v === 1) {
          // Main's mirror may predate this page (a reload): the page's own parts are the page's.
          state = { ...snap, ghost: null };
          reported = snap;
        }
        changed();
        break;
      }
      case EventType.STATE_DELTA: {
        if ((e.metadata as { origin?: string } | undefined)?.origin === 'page') break;
        try {
          state = applyPatch(state, e.delta as JsonPatchOperation[]);
          reported = applyPatch(reported, e.delta as JsonPatchOperation[]);
        } catch { /* out of step: the next snapshot puts it right */ }
        changed();
        break;
      }
      case EventType.RUN_STARTED:
        run = { ...IDLE_RUN, running: true, runId: String(e.runId) };
        changed();
        break;
      case EventType.RUN_FINISHED:
        run = { ...run, running: false };
        changed();
        break;
      case EventType.RUN_ERROR:
        run = { ...run, running: false, error: String(e.message ?? 'error') };
        changed();
        break;
      case EventType.TEXT_MESSAGE_START:
        run = { ...run, text: '' };
        changed();
        break;
      case EventType.TEXT_MESSAGE_CONTENT:
        run = { ...run, text: run.text + String(e.delta ?? '') };
        changed();
        break;
      case EventType.TOOL_CALL_START:
        run = { ...run, tools: [...run.tools, { id: String(e.toolCallId), name: String(e.toolCallName), args: '', result: null }] };
        changed();
        break;
      case EventType.TOOL_CALL_ARGS:
        run = { ...run, tools: run.tools.map((t) => (t.id === e.toolCallId ? { ...t, args: t.args + String(e.delta ?? '') } : t)) };
        changed();
        break;
      case EventType.TOOL_CALL_RESULT:
        run = { ...run, tools: run.tools.map((t) => (t.id === e.toolCallId ? { ...t, result: typeof e.content === 'string' ? e.content : JSON.stringify(e.content) } : t)) };
        changed();
        break;
      case EventType.CUSTOM:
        if (e.name === CUSTOM.request) serve(e.value as UiRequest);
        else if (e.name === CUSTOM.tool) toolListeners.forEach((l) => l(e.value as ToolRan));
        break;
    }
  }

  const off = bridge?.onEvent(receive);

  return {
    state: () => state,
    run: () => run,
    subscribe(l) { listeners.add(l); return () => listeners.delete(l); },
    report(next) {
      // Widgets are main's; everything else is what the page shows.
      const mine = { ...next, widgets: reported.widgets };
      const patch = diffState(reported, mine);
      state = { ...next, widgets: state.widgets };
      if (patch.length === 0) return;
      reported = mine;
      bridge?.report(patch);
      changed();
    },
    onRequest(h) {
      handler = h;
      if (h) for (const r of queued.splice(0)) serve(r);
    },
    onTool(l) { toolListeners.add(l); return () => toolListeners.delete(l); },
    perform(action, args) {
      if (!handler) return Promise.resolve({ text: 'The window is not ready.', isError: true });
      return handler({ id: `local-${Date.now()}`, action, args });
    },
    onEvent(l) { eventListeners.add(l); return () => eventListeners.delete(l); },
    receive,
    dispose() { off?.(); },
  };
}
