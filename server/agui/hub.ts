// The AG-UI hub (docs/agui.md): the one stream of AG-UI events from the canvas agent to the page.
// It turns the agent's chat into run events, keeps a mirror of what the page shows (UiState, the
// page's reports applied), sends STATE_DELTA patches when the agent changes it, and asks the page
// to do things on screen and waits for the answer, as the voice stage's tools do.
import { randomUUID } from 'node:crypto';
import { EventType } from '@ag-ui/core';
import type { ChatUpdate } from '../../shared/chat.ts';
import { CUSTOM, type AguiEvent, type JsonPatchOperation, type UiAction, type UiAnswer } from '../../shared/agui/events.ts';
import { applyPatch, EMPTY_UI_STATE, type UiState } from '../../shared/agui/uiState.ts';
import type { Widget } from '../../shared/agui/widgets.ts';
import { createChatTranslator, type ChatTranslator } from './chatToAgui.ts';

/** How long a page request waits. */
const REQUEST_TIMEOUT_MS = 10_000;
/** Widgets kept (the oldest go first). */
const MAX_WIDGETS = 200;

export interface AguiHubOptions {
  /** Sends one event to the page; false when there is no page to send to. */
  send(e: AguiEvent): boolean;
  now?: () => number;
  /** Widgets as they were last saved, and where to save them. */
  widgets?: Record<string, Widget>;
  saveWidgets?(w: Record<string, Widget>): void;
}

export type AguiHub = ReturnType<typeof createAguiHub>;

export function createAguiHub(opts: AguiHubOptions) {
  const now = opts.now ?? Date.now;
  let state: UiState = { ...EMPTY_UI_STATE, widgets: { ...(opts.widgets ?? {}) } };
  const translators = new Map<string, ChatTranslator>();
  const waits = new Map<string, (r: UiAnswer) => void>();
  const listeners = new Set<(e: AguiEvent) => void>();

  const emit = (e: AguiEvent): boolean => {
    listeners.forEach((l) => l(e));
    return opts.send(e);
  };
  const event = (type: EventType, fields: Record<string, unknown>): AguiEvent => ({ type, timestamp: now(), ...fields }) as AguiEvent;

  /** The agent changed the state: applied to the mirror and sent as a STATE_DELTA. */
  function delta(ops: JsonPatchOperation[], origin = 'agent'): void {
    if (ops.length === 0) return;
    state = applyPatch(state, ops);
    emit(event(EventType.STATE_DELTA, { delta: ops, metadata: { origin } }));
  }

  return {
    /** The state as the page last reported it, with the agent's changes since. */
    state: (): UiState => state,
    snapshot: (): AguiEvent => event(EventType.STATE_SNAPSHOT, { snapshot: state }),
    emit,
    delta,
    /** Events as they are sent (tests, the call log). */
    subscribe(l: (e: AguiEvent) => void): () => void { listeners.add(l); return () => listeners.delete(l); },

    /** One update of the canvas agent's chat (`threadId`: its card id): the run events it makes. */
    chat(threadId: string, u: ChatUpdate): void {
      let t = translators.get(threadId);
      if (!t) { t = createChatTranslator(threadId, { now }); translators.set(threadId, t); }
      for (const e of t(u)) emit(e);
    },

    /** The page's report of what it shows: applied to the mirror. A bad patch is dropped; the
        page sends its whole state again on its next change. Widgets are main's: never reported. */
    report(ops: JsonPatchOperation[]): void {
      const own = ops.filter((o) => !o.path.startsWith('/widgets'));
      try {
        state = applyPatch(state, own);
      } catch { /* out of step: the next report carries it */ }
    },

    /** A new widget: kept, saved, and sent as a STATE_DELTA. */
    addWidget(w: Omit<Widget, 'id' | 'at'>): Widget {
      const widget: Widget = { ...w, id: `w-${randomUUID().slice(0, 8)}`, at: now() };
      const ids = Object.keys(state.widgets);
      const ops: JsonPatchOperation[] = [];
      if (ids.length >= MAX_WIDGETS) {
        const oldest = ids.sort((a, b) => state.widgets[a]!.at - state.widgets[b]!.at).slice(0, ids.length - MAX_WIDGETS + 1);
        for (const id of oldest) ops.push({ op: 'remove', path: `/widgets/${id}` });
      }
      ops.push({ op: 'add', path: `/widgets/${widget.id}`, value: widget });
      delta(ops);
      opts.saveWidgets?.(state.widgets);
      return widget;
    },

    /** A canvas tool ran: a CUSTOM event, so the page can light what it touched. */
    toolRan(name: string, args: Record<string, unknown>, ok: boolean, text: string): void {
      emit(event(EventType.CUSTOM, { name: CUSTOM.tool, value: { name, args, ok, text: text.slice(0, 600) } }));
    },

    /** Asks the page to do something on screen; resolves with what it did, or an error once
        the time is up or when no page is open. */
    request(action: UiAction, args: Record<string, unknown>, timeoutMs = REQUEST_TIMEOUT_MS): Promise<UiAnswer> {
      const id = randomUUID();
      if (!emit(event(EventType.CUSTOM, { name: CUSTOM.request, value: { id, action, args } }))) {
        return Promise.resolve({ text: 'Agent canvas has no window open.', isError: true });
      }
      return new Promise((resolve) => {
        const timer = setTimeout(() => { waits.delete(id); resolve({ text: 'The window did not answer.', isError: true }); }, timeoutMs);
        timer.unref?.();
        waits.set(id, (r) => { clearTimeout(timer); waits.delete(id); resolve(r); });
      });
    },
    answer(id: string, r: UiAnswer): void { waits.get(id)?.(r); },
  };
}
