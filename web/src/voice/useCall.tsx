// The page's one call (call.ts), made once and shared with the views that show it: the call
// layer in the agent's panel, the stage beside the canvas, the globe button, the composer's mic.
import { createContext, useContext, useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import type { Layout, Snapshot } from '../../../shared/types.ts';
import type { VoiceBridge } from '../../../shared/voice.ts';
import { agentBridge, chatBridge, profileBridge } from '../bridge.ts';
import { readChat, subscribeChat } from '../chat/useChat.ts';
import { createCall, type CallApi, type CallState } from './call.ts';
import type { Target } from './director.ts';
import { scriptedCall } from './preview.ts';
import { scriptMicLevel } from './micLevel.ts';
import type { AgentChat } from './speech.ts';
import type { StageState } from './stage.ts';
import { canvasTargets, type PreviewPin } from './targets.ts';

declare global {
  interface Window {
    canvasVoice?: VoiceBridge;
    /** The console's way in (and the e2e run's): agentCanvasVoice.preview() plays a scripted call. */
    agentCanvasVoice?: { call: CallApi; preview(fast?: boolean, script?: 'tour' | 'arrange', hold?: number): Promise<void>; micLevel(level: number | null): void };
  }
}

export interface CallInputs {
  snapshot: Snapshot | null;
  layout: Layout | null;
  previews: readonly PreviewPin[];
  /** The conversation the agent's panel shows (or would continue), or null. */
  agentChatId: string | null;
  /** Glide the canvas to a target. */
  travel(t: Target): void;
  /** A conversation the call started: the panel follows it. */
  onAgentStarted(id: string): void;
}

const CallContext = createContext<CallApi | null>(null);

export function CallProvider({ inputs, children }: { inputs: CallInputs; children: ReactNode }) {
  const latest = useRef(inputs);
  latest.current = inputs;
  const call = useRef<CallApi | null>(null);
  if (call.current === null) {
    const chat: AgentChat = {
      current: () => latest.current.agentChatId,
      start: async (text) => {
        const id = await agentBridge.start(text, []);
        latest.current.onAgentStarted(id);
        return id;
      },
      send: (id, text) => chatBridge.send(id, text, []),
      interrupt: (id) => chatBridge.interrupt(id),
      watch: (id, cb) => subscribeChat(id, () => cb(readChat(id))),
    };
    call.current = createCall({
      bridge: typeof window !== 'undefined' ? window.canvasVoice ?? null : null,
      snapshot: () => latest.current.snapshot,
      layout: () => latest.current.layout,
      targets: () => canvasTargets(latest.current.snapshot, latest.current.layout, latest.current.previews),
      travel: (t) => latest.current.travel(t),
      agentChat: chat,
      usage: (period) => profileBridge.usage(period),
    });
  }
  const api = call.current;

  useEffect(() => {
    const preview = (fast = false, script: 'tour' | 'arrange' = 'tour', hold?: number) => api.preview(scriptedCall({ fast, script, hold, snapshot: () => latest.current.snapshot }));
    // micLevel(x): a scripted microphone level, 0 to 1 (null gives it back), for the e2e run and
    // the comparison screenshots of the composer's glow.
    window.agentCanvasVoice = { call: api, preview, micLevel: scriptMicLevel };
    return () => { delete window.agentCanvasVoice; };
  }, [api]);

  // ?preview=layer: a scripted call once the canvas is there.
  const wantsPreview = useRef(new URLSearchParams(window.location.search).get('preview') === 'layer');
  useEffect(() => {
    if (!wantsPreview.current || !inputs.snapshot) return;
    wantsPreview.current = false;
    void api.preview(scriptedCall({ snapshot: () => latest.current.snapshot }));
  }, [api, inputs.snapshot]);

  useEffect(() => () => api.dispose(), [api]);
  return <CallContext.Provider value={api}>{children}</CallContext.Provider>;
}

export function useCallApi(): CallApi | null {
  return useContext(CallContext);
}

const NO_CALL: CallState = { on: false, mode: null, phase: 'connecting', heard: '', heardDone: false, said: '', error: null, muted: false, title: '', step: null, gate: null, view: 'docked', listenWith: null };

export function useCallState(): CallState {
  const api = useCallApi();
  return useSyncExternalStore((l) => api?.subscribe(l) ?? (() => {}), () => api?.state ?? NO_CALL);
}

const NO_STAGE: StageState = { cards: [], lit: null, current: null };
export function useStage(): StageState {
  const api = useCallApi();
  return useSyncExternalStore((l) => api?.stage.subscribe(l) ?? (() => {}), () => api?.stage.get() ?? NO_STAGE);
}
