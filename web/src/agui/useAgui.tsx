// The page's one AG-UI client (client.ts), shared with the views: the controller that enacts the
// agent's changes, the widgets in the chat and on the stage, and the predictor's ghost.
import { createContext, useContext, useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import type { AguiBridge } from '../../../shared/agui/events.ts';
import type { Ghost, UiState } from '../../../shared/agui/uiState.ts';
import type { Widget } from '../../../shared/agui/widgets.ts';
import { createAguiClient, type AguiClient, type RunView } from './client.ts';

declare global {
  interface Window {
    canvasAgui?: AguiBridge;
    /** The console's way in (and the e2e run's). */
    agentCanvasAgui?: { client: AguiClient; ghost: GhostStore };
  }
}

/** The predictive preview (predict.ts): local to the page, reported with the rest of the state. */
export function createGhostStore() {
  let ghost: Ghost | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => ghost,
    /** The last clear was a send: what the ghost showed stays for the agent's answer. */
    sent: false,
    /** Clears the ghost; `sent` when the message went (the view stays where it glided). */
    clear(sent: boolean): void {
      this.sent = sent;
      this.set(null);
    },
    set(next: Ghost | null): void {
      if (next !== null) this.sent = false;
      if (next === ghost || (next === null && ghost === null)) return;
      if (next && ghost && JSON.stringify(next) === JSON.stringify(ghost)) return;
      ghost = next;
      listeners.forEach((l) => l());
    },
    subscribe(l: () => void): () => void { listeners.add(l); return () => listeners.delete(l); },
  };
}
export type GhostStore = ReturnType<typeof createGhostStore>;

interface Agui { client: AguiClient; ghost: GhostStore }
const AguiContext = createContext<Agui | null>(null);

export function AguiProvider({ children }: { children: ReactNode }) {
  const ref = useRef<Agui | null>(null);
  if (ref.current === null) {
    ref.current = { client: createAguiClient(typeof window !== 'undefined' ? window.canvasAgui ?? null : null), ghost: createGhostStore() };
  }
  const agui = ref.current;
  useEffect(() => {
    window.agentCanvasAgui = agui;
    return () => { delete window.agentCanvasAgui; agui.client.dispose(); };
  }, [agui]);
  return <AguiContext.Provider value={agui}>{children}</AguiContext.Provider>;
}

export function useAgui(): Agui | null {
  return useContext(AguiContext);
}

const noop = () => () => {};
export function useUiState(): UiState | null {
  const a = useAgui();
  return useSyncExternalStore(a ? a.client.subscribe : noop, () => a?.client.state() ?? null);
}

export function useWidget(id: string | null): Widget | null {
  const s = useUiState();
  return id ? s?.widgets[id] ?? null : null;
}

export function useRun(): RunView | null {
  const a = useAgui();
  return useSyncExternalStore(a ? a.client.subscribe : noop, () => a?.client.run() ?? null);
}

export function useGhost(): Ghost | null {
  const a = useAgui();
  return useSyncExternalStore(a ? a.ghost.subscribe : noop, () => a?.ghost.get() ?? null);
}
