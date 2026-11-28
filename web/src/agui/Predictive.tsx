// The predictor on screen (predict.ts, docs/agui.md): it follows the composer's text (or the
// call's live transcript), sets the ghost, offers sessions as chips under the field, and shows a
// preview card beside the stage. Nothing here changes state; a chip is the owner's own click.
import { useEffect, useRef } from 'react';
import type { Ghost } from '../../../shared/agui/uiState.ts';
import { parseTargetKey, targetKey } from '../../../shared/agui/uiState.ts';
import { canvasTargets } from '../voice/targets.ts';
import { useCallState } from '../voice/useCall.tsx';
import { voiceSettings } from '../voice/settings.ts';
import { predict } from './predict.ts';
import { useAgui, useGhost } from './useAgui.tsx';
import { useWidgetData, WidgetCard } from './Widget.tsx';

/** How long the text rests before the rules run. */
export const PREDICT_DEBOUNCE_MS = 160;
/** How long it rests before the model is asked, when the rules found nothing. */
const MODEL_REST_MS = 1000;
const MODEL_GAP_MS = 3000;

export function usePrediction(text: string, enabled: boolean, source: Ghost['source'] = 'typing'): void {
  const agui = useAgui();
  const data = useWidgetData();
  const latest = useRef(data);
  latest.current = data;
  const model = useRef({ busy: false, last: 0 });

  useEffect(() => {
    if (!enabled || !agui) return;
    if (!text.trim()) { agui.ghost.clear(false); return; }
    const ctx = () => ({ sessions: latest.current?.snapshot?.sessions ?? [], layout: latest.current?.layout ?? null });
    const timer = setTimeout(() => agui.ghost.set(predict(text, ctx(), source)), PREDICT_DEBOUNCE_MS);
    // Nothing matched a rule: a longer question that has rested may go to the director's small
    // model, when the owner allows it (Settings → Voice), one call at a time.
    const slow = setTimeout(() => {
      const m = model.current;
      const bridge = window.canvasVoice;
      if (!bridge || agui.ghost.get() !== null || m.busy || Date.now() - m.last < MODEL_GAP_MS) return;
      if (text.trim().split(/\s+/).length < 4 || !voiceSettings().directorModel) return;
      const targets = canvasTargets(latest.current?.snapshot ?? null, latest.current?.layout ?? null).filter((t) => t.kind === 'session' || t.kind === 'zone');
      if (targets.length === 0) return;
      m.busy = true;
      m.last = Date.now();
      const asked = text;
      void bridge.direct({ items: targets.map((t) => ({ key: t.key, name: t.name, kind: t.kind })), script: asked, clauses: [asked] })
        .then((a) => {
          const key = a.picks[0];
          const t = key ? parseTargetKey(key) : null;
          if (!t || agui.ghost.get() !== null) return;
          agui.ghost.set({ source, intent: 'model', lit: [targetKey(t.kind, t.id)], focus: t, card: null, suggestions: [] });
        })
        .catch(() => {})
        .finally(() => { m.busy = false; });
    }, MODEL_REST_MS);
    return () => { clearTimeout(timer); clearTimeout(slow); };
  }, [text, enabled, agui, source]);

  useEffect(() => (enabled && agui ? () => agui.ghost.clear(false) : undefined), [enabled, agui]);
}

/** Chips under the composer: the sessions or zones an "open …" means. */
export function PredictedSuggestions({ onPick }: { onPick(): void }) {
  const agui = useAgui();
  const ghost = useGhost();
  const list = ghost?.suggestions ?? [];
  if (!agui || list.length === 0) return null;
  const pick = (s: Ghost['suggestions'][number]) => {
    agui.ghost.clear(true);
    void (s.kind === 'session' ? agui.client.perform('open_panel', { panel: 'session', id: s.id }) : agui.client.perform('navigate_board', { kind: s.kind, id: s.id }));
    onPick();
  };
  return (
    <div className="agui-suggestions" role="group" aria-label="Suggestions" data-testid="agui-suggestions">
      <span className="agui-ghost-tag">Open</span>
      {list.map((s) => <button key={s.key} type="button" title={s.label} onClick={() => pick(s)}>{s.label}</button>)}
    </div>
  );
}

/** The ghost's preview card, beside the stage: dashed, marked Preview, gone with the ghost. */
export function GhostStage() {
  const ghost = useGhost();
  if (!ghost?.card) return null;
  return (
    <aside className="agui-ghost-stage agui-ghost-card" aria-label="Preview" data-testid="agui-ghost" data-intent={ghost.intent}>
      <WidgetCard widget={ghost.card} place="ghost" header={<span className="agui-ghost-tag">Preview</span>} />
    </aside>
  );
}

/** On a call, the ghost follows what the owner is saying, and goes when the utterance ends (the
    agent's own answer takes over then). */
export function SpeechPredictor() {
  const s = useCallState();
  usePrediction(s.on && !s.heardDone ? s.heard : '', s.on, 'speech');
  return null;
}
