// The page's hands for the canvas agent (docs/agui.md). It reports what is on screen as the shared
// UI state, and does what main asks (open_panel, navigate_board, filter_board, light, the stage)
// through the same calls a click makes. Lights, filters and the predictor's ghost are style rules
// on the board's own selectors, so nothing re-renders the canvas and nothing moves.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { UiAnswer, UiRequest } from '../../../shared/agui/events.ts';
import { targetKey, type BoardFilter, type UiState, type PanelSize } from '../../../shared/agui/uiState.ts';
import type { Layout, Snapshot } from '../../../shared/types.ts';
import { resolveTarget, canvasTargets, type PreviewPin } from '../voice/targets.ts';
import type { Target } from '../voice/director.ts';
import { useCallApi, useStage } from '../voice/useCall.tsx';
import { chatFlags } from '../canvas/conversations.ts';
import { matchSessions } from './sessions.ts';
import { useAgui, useGhost } from './useAgui.tsx';

/** What the controller reads of the app, and the calls it makes. App.tsx passes them. */
export interface UiControls {
  selectedId: string | null;
  agentOpen: boolean;
  mode: 'panel' | 'full';
  panelWidth: number | null;
  explorerId: string | null;
  previewId: string | null;
  settingsOpen: boolean;
  openAgent(): void;
  openSession(id: string): void;
  closeChat(): void;
  setMode(m: 'panel' | 'full'): void;
  /** Sets the panel's width for now (not saved as the owner's choice). */
  setPanelWidth(w: number | null): void;
  setExplorer(zone: string | null): void;
  setSettings(open: boolean): void;
  showPreview(session: string, on: boolean): void;
  /** Glide the canvas (the voice call's travel), or fit the whole board. */
  travel(t: Target | 'fit'): void;
  /** The view now, and a glide back to it: a ghost's glide goes back when the preview is dropped. */
  view(): { x: number; y: number; k: number };
  restoreView(t: { x: number; y: number; k: number }): void;
}

/** Panel widths the agent asks for by name; the panel's own clamp keeps the canvas in view. */
export const PANEL_SIZES: Record<Exclude<PanelSize, 'full'>, number> = { narrow: 400, medium: 560, wide: 780 };
/** How long a light set by `light` stays (the stage's own fades after STAGE_LIGHT_MS). */
export const LIGHT_MS = 8000;

const css = (s: string) => CSS.escape(s);
function selectorOf(key: string, previews: readonly PreviewPin[]): string | null {
  const i = key.indexOf(':');
  const kind = key.slice(0, i);
  const id = key.slice(i + 1);
  switch (kind) {
    case 'session': return `.board [data-card-id="${css(id)}"]`;
    case 'zone': return `.board .zone[data-zone-id="${css(id)}"]`;
    case 'note': case 'image': return `.board [data-item-id="${css(id)}"]`;
    case 'preview': return previews.some((p) => p.session === id) ? `.board [data-preview-session="${css(id)}"]` : null;
    default: return null;
  }
}

/** The style rules for what is lit, filtered and previewed. Exported for tests. */
export function boardRules(opts: { lit: string[]; ghostLit: string[]; filterIds: string[] | null; previews: readonly PreviewPin[] }): string {
  const rules: string[] = [];
  const lit = opts.lit.map((k) => selectorOf(k, opts.previews)).filter((s): s is string => s !== null);
  if (lit.length) rules.push(`:is(${lit.join(', ')}) { box-shadow: 0 0 0 1px var(--stage-edge), 0 0 24px 2px var(--stage-glow), var(--card-shadow); animation: agui-light var(--t-agui-light) var(--ease-out) 1 forwards; }`);
  const ghost = opts.ghostLit.filter((k) => !opts.lit.includes(k)).map((k) => selectorOf(k, opts.previews)).filter((s): s is string => s !== null);
  if (ghost.length) rules.push(`:is(${ghost.join(', ')}) { outline: 1px dashed var(--ghost-edge); outline-offset: 4px; animation: agui-ghost-in var(--t-ghost) var(--ease-out) both; }`);
  if (opts.filterIds !== null) {
    const keep = opts.filterIds.map((id) => `[data-card-id="${css(id)}"]`);
    rules.push(`.board [data-card-id]${keep.length ? `:not(${keep.join(', ')})` : ''} { opacity: var(--filter-dim); transition: opacity var(--t-filter) var(--ease-out); }`);
  }
  return rules.join('\n');
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const ok = (text: string): UiAnswer => ({ text, isError: false });
const fail = (text: string): UiAnswer => ({ text, isError: true });

export function UiController({ controls, snapshot, layout, previews }: { controls: UiControls; snapshot: Snapshot | null; layout: Layout | null; previews: readonly PreviewPin[] }) {
  const agui = useAgui();
  const call = useCallApi();
  const stage = useStage();
  const ghost = useGhost();
  const [lit, setLit] = useState<string[]>([]);
  const [filter, setFilter] = useState<BoardFilter | null>(null);
  const [focus, setFocus] = useState<UiState['board']['focus']>(null);
  const [activityOpen, setActivityOpen] = useState(false);
  const [section, setSection] = useState<string | null>(null);
  const seq = useRef(0);
  const latest = useRef({ controls, snapshot, layout, previews });
  latest.current = { controls, snapshot, layout, previews };

  // The activity log is a popover: its open state is the DOM's.
  useEffect(() => {
    const onToggle = (e: Event) => {
      if ((e.target as Element | null)?.id === 'activity-log') setActivityOpen((e as ToggleEvent).newState === 'open');
    };
    document.addEventListener('toggle', onToggle, true);
    return () => document.removeEventListener('toggle', onToggle, true);
  }, []);
  useEffect(() => { if (!controls.settingsOpen) setSection(null); }, [controls.settingsOpen]);

  // ---- what is on screen, reported ----
  const state = useMemo((): Omit<UiState, 'widgets'> => {
    const sessionOpen = controls.selectedId !== null && !controls.agentOpen;
    const chat = (open: boolean) => ({ open, view: open ? controls.mode : 'panel' as const, width: open ? controls.panelWidth : null });
    return {
      v: 1,
      open: { session: controls.agentOpen ? 'agent' : controls.selectedId },
      panels: {
        agent: chat(controls.agentOpen),
        session: chat(sessionOpen),
        stage: { open: stage.cards.length > 0 },
        activity: { open: activityOpen },
        settings: { open: controls.settingsOpen, section: controls.settingsOpen ? section : null },
        explorer: { zone: controls.explorerId },
        preview: { session: controls.previewId },
      },
      stage: {
        cards: stage.cards.map((c) => ({ id: c.id, kind: c.kind, ref: c.ref, pinned: c.pinned })),
        lit: stage.lit ? stage.lit.key : null,
      },
      board: { focus, lit, filter },
      ghost,
    };
  }, [controls.selectedId, controls.agentOpen, controls.mode, controls.panelWidth, controls.explorerId, controls.previewId, controls.settingsOpen,
    stage, activityOpen, section, focus, lit, filter, ghost]);
  useEffect(() => {
    if (!agui) return;
    agui.client.report({ ...state, widgets: agui.client.state().widgets });
  }, [agui, state]);

  // Lights set by `light` go out by themselves, or when the owner clicks on the board.
  useEffect(() => {
    if (lit.length === 0) return;
    const timer = setTimeout(() => setLit([]), LIGHT_MS);
    const onDown = (e: PointerEvent) => { if (e.target instanceof Element && e.target.closest('.board')) setLit([]); };
    document.addEventListener('pointerdown', onDown, true);
    return () => { clearTimeout(timer); document.removeEventListener('pointerdown', onDown, true); };
  }, [lit]);

  // ---- main's requests ----
  useEffect(() => {
    if (!agui) return;
    const targets = () => canvasTargets(latest.current.snapshot, latest.current.layout, latest.current.previews);
    const resolve = (a: Record<string, unknown>) => resolveTarget(targets(), str(a.kind), str(a.id), str(a.name));
    const sized = (a: Record<string, unknown>) => {
      const size = str(a.size) as PanelSize | undefined;
      const c = latest.current.controls;
      // The panel eases to the width asked for (motion.css), rather than jumping.
      const app = document.querySelector('.app');
      app?.classList.add('is-agui-resizing');
      setTimeout(() => app?.classList.remove('is-agui-resizing'), 400);
      if (size === 'full') c.setMode('full');
      else if (size) { c.setMode('panel'); c.setPanelWidth(PANEL_SIZES[size]); }
    };
    const handle = async (r: UiRequest): Promise<UiAnswer> => {
      const a = r.args;
      const c = latest.current.controls;
      switch (r.action) {
        case 'chat_flags': return chatFlags(latest.current.snapshot, a);
        case 'open_panel': {
          const panel = str(a.panel);
          if (panel === 'agent') { c.openAgent(); sized(a); return ok('Your chat panel is open.'); }
          if (panel === 'session' || panel === 'preview') {
            const id = str(a.id);
            const s = id ? latest.current.snapshot?.sessions.find((x) => x.id === id) ?? null : null;
            if (!s) return fail(`No session has the id ${id ?? '(none given)'}. canvas_overview lists them.`);
            c.openSession(s.id);
            sized(a);
            if (panel === 'preview') c.showPreview(s.id, true);
            return ok(`Opened ${panel === 'preview' ? 'the preview of' : 'the chat of'} "${s.name || s.id}".`);
          }
          if (panel === 'stage') {
            if (stageEmpty()) return fail('The stage is empty: put a card up with show_card or render_widget (place stage).');
            document.querySelector('.voice-stage')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
            return ok('The stage is in view.');
          }
          if (panel === 'activity') {
            const el = document.getElementById('activity-log');
            if (!el) return fail('The activity log is not available.');
            if (!el.matches(':popover-open')) el.showPopover();
            return ok('The activity log is open.');
          }
          if (panel === 'settings') {
            c.setSettings(true);
            const want = str(a.section);
            const found = want ? await openSection(want) : null;
            setSection(found);
            return ok(want ? (found ? `Settings is open at ${found}.` : `Settings is open; it has no section called "${want}".`) : 'Settings is open.');
          }
          if (panel === 'explorer') {
            const id = str(a.id);
            const zone = latest.current.layout?.zones.find((z) => z.id === id);
            if (!zone) return fail(`No zone has the id ${id ?? '(none given)'}. canvas_overview lists them.`);
            c.setExplorer(zone.id);
            return ok(`The files of "${zone.name}" are open.`);
          }
          return fail(`There is no panel called ${panel}.`);
        }
        case 'close_panel': {
          const panel = str(a.panel);
          if (panel === 'agent' || panel === 'session') { if (panel === 'agent' ? c.agentOpen : c.selectedId !== null && !c.agentOpen) c.closeChat(); return ok('Closed.'); }
          if (panel === 'preview') { if (c.previewId) c.showPreview(c.previewId, false); return ok('Closed.'); }
          if (panel === 'activity') { const el = document.getElementById('activity-log'); if (el?.matches(':popover-open')) el.hidePopover(); return ok('Closed.'); }
          if (panel === 'settings') { c.setSettings(false); return ok('Closed.'); }
          if (panel === 'explorer') { c.setExplorer(null); return ok('Closed.'); }
          if (panel === 'stage') { call?.runStage('clear_stage', { all: true }); return ok('The stage is cleared.'); }
          return fail(`There is no panel called ${panel}.`);
        }
        case 'navigate_board': {
          if (a.fit === true) {
            c.travel('fit');
            setFocus({ kind: 'fit', id: null, seq: ++seq.current });
            return ok('The whole board is in view.');
          }
          const t = resolve(a);
          if (!t || t.kind === 'card') return fail(`Nothing on the canvas is called ${str(a.name) ?? str(a.id) ?? 'that'}. canvas_overview lists what is there.`);
          c.travel(t);
          setFocus({ kind: t.kind, id: t.id, seq: ++seq.current });
          return ok(`Glided to the ${t.kind} "${t.name}".`);
        }
        case 'filter_board': {
          const f: BoardFilter = { state: str(a.state) ?? null, zone: str(a.zone) ?? null, query: str(a.query) ?? null };
          if (!f.state && !f.zone && !f.query) { setFilter(null); return ok('The filter is off.'); }
          if (f.zone && !latest.current.layout?.zones.some((z) => z.id === f.zone)) return fail(`No zone has the id ${f.zone}.`);
          setFilter(f);
          const n = matchSessions(latest.current.snapshot?.sessions ?? [], latest.current.layout, f).length;
          return ok(`${n} session${n === 1 ? '' : 's'} stay bright; the rest are dimmed.`);
        }
        case 'light': {
          if (a.clear === true) { setLit([]); return ok('The lights are out.'); }
          const items = Array.isArray(a.items) ? a.items as Record<string, unknown>[] : [];
          const found = items.map(resolve).filter((t): t is Target => t !== null && t.kind !== 'card');
          if (found.length === 0) return fail('None of those is on the canvas. canvas_overview lists what is there.');
          setLit(found.map((t) => targetKey(t.kind, t.id)));
          return ok(`Lit ${found.map((t) => `"${t.name}"`).join(', ')}.${found.length < items.length ? ` ${items.length - found.length} could not be found.` : ''}`);
        }
        case 'stage': {
          if (!call) return fail('The stage is not available.');
          return call.runStage(String(a.tool), (a.args as Record<string, unknown>) ?? {});
        }
      }
      return fail(`Unknown request ${String(r.action)}.`);
    };
    const stageEmpty = () => (call?.stage.get().cards.length ?? 0) === 0;
    agui.client.onRequest(handle);
    // A tool that touched something on the board lights it for a moment.
    const offTool = agui.client.onTool((t) => {
      if (!t.ok) return;
      const id = str(t.args.id) ?? str(t.args.sessionId) ?? str(t.args.zoneId);
      const kind = t.name === 'move_session' ? 'session' : /zone/.test(t.name) && t.name !== 'delete_zone' ? 'zone' : /note/.test(t.name) && t.name !== 'delete_note' ? 'note' : null;
      if (id && kind) setLit([targetKey(kind, id)]);
    });
    return () => { agui.client.onRequest(null); offTool(); };
  }, [agui, call]);

  // ---- the ghost's glide: there and back ----
  const ghostFocus = ghost?.focus ?? null;
  const ghostKey = ghostFocus ? targetKey(ghostFocus.kind, ghostFocus.id) : null;
  const before = useRef<{ x: number; y: number; k: number } | null>(null);
  useEffect(() => {
    if (!ghostFocus) return;
    const t = canvasTargets(latest.current.snapshot, latest.current.layout, latest.current.previews).find((x) => x.kind === ghostFocus.kind && x.id === ghostFocus.id);
    if (!t) return;
    before.current ??= latest.current.controls.view();
    latest.current.controls.travel(t);
  }, [ghostKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // The ghost went: sent (the agent takes over, the view stays) or dropped (the view goes back).
  const ghostOn = ghost !== null;
  useEffect(() => {
    if (ghostOn || !before.current) return;
    const back = before.current;
    before.current = null;
    if (agui?.ghost.sent !== true) latest.current.controls.restoreView(back);
  }, [ghostOn, agui]);

  const filterIds = useMemo(() => (filter ? matchSessions(snapshot?.sessions ?? [], layout, filter).map((s) => s.id) : null), [filter, snapshot, layout]);
  const rules = boardRules({ lit, ghostLit: ghost?.lit ?? [], filterIds, previews });
  useEffect(() => {
    if (!rules) return;
    const style = document.createElement('style');
    style.dataset.aguiBoard = '';
    style.textContent = rules;
    document.head.append(style);
    return () => style.remove();
  }, [rules]);
  return null;
}

/** Settings' section by its name: the heading, tab or row whose words match, clicked or shown. */
async function openSection(want: string): Promise<string | null> {
  const w = want.trim().toLowerCase();
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    const root = document.querySelector('.pf-page, [data-testid="profile-page"], dialog[open]');
    if (!root) continue;
    const els = [...root.querySelectorAll<HTMLElement>('[role="tab"], nav button, nav a, h2, h3, legend, .pf-setting-name')];
    const el = els.find((e) => e.textContent?.trim().toLowerCase() === w) ?? els.find((e) => e.textContent?.trim().toLowerCase().includes(w));
    if (!el) continue;
    if (el.matches('[role="tab"], nav button, nav a')) el.click();
    else el.scrollIntoView({ block: 'start', behavior: 'smooth' });
    return el.textContent?.trim() ?? want;
  }
  return null;
}
