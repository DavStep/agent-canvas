// Buttons. Only the catalogue's actions; a tool that changes things, or one the page does not
// know, asks for a Confirm first and then runs with confirmed (runVoiceTool), as before.
import { useState } from 'react';
import type { Block, WidgetAction } from '../../../../shared/widgets/schema.ts';
import { useAgui } from '../../agui/useAgui.tsx';
import { describeWrite } from '../../voice/consent.ts';
import { useWidgetData } from '../data.tsx';

let writes: Promise<Set<string>> | null = null;
let known: Promise<Set<string>> | null = null;
const tools = () => window.canvasVoice?.tools() ?? Promise.resolve([]);
const writeTools = (): Promise<Set<string>> => (writes ??= tools().then((ts) => new Set(ts.filter((t) => t.write).map((t) => t.name))).catch(() => new Set<string>()));
const knownTool = async (name: string): Promise<boolean> => (await (known ??= tools().then((ts) => new Set(ts.map((t) => t.name))).catch(() => new Set<string>()))).has(name);
/** Tests: read the tool lists again. */
export const forgetToolLists = () => { writes = null; known = null; };

export function ActionsBlock({ block }: { block: Extract<Block, { type: 'actions' }> }) {
  const data = useWidgetData();
  const agui = useAgui();
  const [asking, setAsking] = useState<number | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(a: WidgetAction): Promise<string> {
    const c = agui?.client;
    switch (a.kind) {
      case 'open_session': return (await c?.perform('open_panel', { panel: 'session', id: a.id }))?.text ?? '';
      case 'point_at': {
        await c?.perform('navigate_board', { kind: a.target, id: a.id });
        return (await c?.perform('light', { items: [{ kind: a.target, id: a.id }] }))?.text ?? '';
      }
      case 'open_panel': return (await c?.perform('open_panel', { panel: a.panel, id: a.id, section: a.section }))?.text ?? '';
      case 'navigate_board': return (await c?.perform('navigate_board', a.target === 'fit' ? { fit: true } : { kind: a.target, id: a.id }))?.text ?? '';
      case 'ask': data?.ask(a.text); return 'Sent.';
      case 'tool': {
        if (!window.canvasVoice) return 'Not available here.';
        return (await window.canvasVoice.runTool(a.name, a.args ?? {}, true)).text;
      }
    }
  }

  async function press(i: number): Promise<void> {
    const it = block.items[i]!;
    const isTool = it.action.kind === 'tool';
    const needs = it.confirm === true || (isTool && ((await writeTools()).has((it.action as { name: string }).name) || !(await knownTool((it.action as { name: string }).name))));
    if (needs && asking !== i) { setAsking(i); setNote(null); return; }
    setAsking(null);
    setBusy(true);
    try { setNote(await run(it.action)); } catch (e) { setNote(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }

  const asked = asking !== null ? block.items[asking]! : null;
  return (
    <div className="wk-actions">
      <div className="wk-buttons">
        {block.items.map((it, i) => (
          <button key={i} type="button" disabled={busy} className={`wk-btn is-${it.tone ?? (i === 0 ? 'primary' : 'neutral')}`} onClick={() => void press(i)}>{it.label}</button>
        ))}
      </div>
      {asked && (
        <div className="wk-confirm" role="alertdialog" aria-label="Confirm">
          <span>{asked.action.kind === 'tool' ? `${describeWrite(asked.action.name, asked.action.args ?? {})}?` : `${asked.label}?`}</span>
          <button type="button" className="wk-btn is-primary" onClick={() => void press(asking!)}>Confirm</button>
          <button type="button" className="wk-btn is-neutral" onClick={() => setAsking(null)}>Cancel</button>
        </div>
      )}
      {note && <p className="wk-note" role="status">{note}</p>}
    </div>
  );
}
