// The Dock's live planet, without Electron: which state it shows (dockTone, from the shared
// attention rule) and when it turns (DockAnimator). The frames are drawn once (planetIcon.ts:
// PlanetLoop); a tick only hands the next one to the Dock, 5 a second, and only while
// it may move: the setting is on, Reduce Motion is off, a window is showing, the screen is
// unlocked and Low Power Mode is off. Otherwise it holds its frame, still tinted with the state.
// electron/dockIcon.ts wires it to the app.
import { attentionOf, replyReason, type AttentionFacts } from '../shared/attention.ts';
import { isInterrupted } from '../shared/interruption.ts';
import type { PlanetTone } from './planetIcon.ts';

/** The app's state as the Dock shows it, the most pressing first: a session cut off (red), one
    waiting on the owner (amber), one that made something to look at (purple), any at work (a
    light tint, turning faster), else at rest. The canvas agent counts when it waits on an
    approval or a question (as the Dock badge counts it) or is at work. */
export function dockTone(s: { sessions: readonly AttentionFacts[]; agent?: AttentionFacts | null }): PlanetTone {
  const agent = s.agent ?? null;
  if (s.sessions.some(isInterrupted)) return 'interrupted';
  const agentWaits = agent?.state === 'needs_you' && (agent.need === 'permission' || agent.need === 'question');
  let look = false;
  for (const c of s.sessions) {
    const a: string | null = attentionOf(c);
    // 'look' is its own answer once the attention rule says so; until then a finished turn that
    // only shows something is the same thing.
    const shows = a === 'look' || (a === 'needs' && replyReason(c) === 'shows');
    if (a === 'needs' && !shows) return 'needs';
    if (shows) look = true;
  }
  if (agentWaits) return 'needs';
  if (look) return 'look';
  if (agent?.state === 'working' || s.sessions.some((c) => c.state === 'working')) return 'working';
  return 'idle';
}

/** Low Power Mode, as `pmset -g` reports it ("powermode 1", or "lowpowermode 1" on older macOS). */
export const lowPowerIn = (pmset: string): boolean => /^\s*(?:lowpowermode|powermode)\s+1\b/m.test(pmset);

/** What may stop the planet turning. */
export interface DockConditions {
  /** Settings → "Animate Dock icon". */
  enabled: boolean;
  /** macOS Reduce Motion. */
  reducedMotion: boolean;
  /** No window showing (hidden with ⌘H, or the app finishing work in the background). */
  hidden: boolean;
  /** The screen locked, or the Mac asleep. */
  locked: boolean;
  /** Low Power Mode, or the Mac running hot. */
  lowPower: boolean;
}

export interface DockDeps {
  /** Puts frame `index` in `tone` on the Dock. */
  show(index: number, tone: PlanetTone): void;
  /** Calls `fn` every `ms`; the returned function stops it. */
  every(ms: number, fn: () => void): () => void;
}

/** Frames a second. Each one costs a fixed handover to the Dock (setApplicationIconImage), about
    0.17% of a core in the app and a little in the Dock whatever the image's size, so 10 a second
    would cost about 2%: at 5 the app stays under 1%. The steps are small (2.4° of the ball's turn,
    the rings' particles a little more), so it still reads as a slow, steady turn on the dots. */
export const DOCK_FPS = 5;
/** One turn of the ball in the loop: 30 s at rest; at work it steps two frames a tick (15 s). */
export const DOCK_FRAMES = 150;

export class DockAnimator {
  private tone: PlanetTone = 'idle';
  private frame = 0;
  private stop: (() => void) | null = null;
  private shown: { frame: number; tone: PlanetTone } | null = null;
  private cond: DockConditions = { enabled: true, reducedMotion: false, hidden: false, locked: false, lowPower: false };

  constructor(private readonly deps: DockDeps, private readonly frames = DOCK_FRAMES) {}

  get moving(): boolean { return this.stop !== null; }
  get state(): { tone: PlanetTone; frame: number; moving: boolean } { return { tone: this.tone, frame: this.frame, moving: this.moving }; }

  /** Whether it may turn now. */
  private mayMove(): boolean {
    const c = this.cond;
    return c.enabled && !c.reducedMotion && !c.hidden && !c.locked && !c.lowPower;
  }

  setTone(tone: PlanetTone): void {
    if (tone === this.tone) return;
    this.tone = tone;
    // Still or not, the new colour shows at once.
    this.draw();
  }

  set(patch: Partial<DockConditions>): void {
    this.cond = { ...this.cond, ...patch };
    this.sync();
  }

  /** Starts showing: the first frame in the current tone, then turning if it may. */
  start(): void {
    this.draw();
    this.sync();
  }

  dispose(): void {
    this.stop?.();
    this.stop = null;
  }

  private sync(): void {
    const move = this.mayMove();
    if (move && !this.stop) this.stop = this.deps.every(1000 / DOCK_FPS, () => this.tick());
    if (!move && this.stop) { this.stop(); this.stop = null; }
  }

  private tick(): void {
    this.frame = (this.frame + (this.tone === 'working' ? 2 : 1)) % this.frames;
    this.draw();
  }

  private draw(): void {
    if (this.shown?.frame === this.frame && this.shown.tone === this.tone) return;
    this.shown = { frame: this.frame, tone: this.tone };
    this.deps.show(this.frame, this.tone);
  }
}
