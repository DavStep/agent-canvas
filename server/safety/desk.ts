// Who may set a session's safety level, and to what (shared/safety.ts holds the rules; this
// carries them out for the main process). The owner's own click in the app may pick any level.
// Everything else (the canvas agent, an orchestrator, a scheduled run, a workflow, a comment)
// is an "agent": it gets at most Auto for a session it starts, and may only lower a level.
// Every path that starts a session or changes a level goes through here, so the rule lives in
// one place and can be tested without Electron.
import type { NewSessionRequest } from '../../shared/bridge.ts';
import type { SessionProvider } from '../../shared/chat.ts';
import {
  levelOf, mayChange, modeAllowed, RAISE_REFUSED, resolveStart, SAFETY_LABEL, type SafetyActor, type SafetyLevel,
} from '../../shared/safety.ts';

/** A level change that was not allowed; its message is what the asker is told. */
export class SafetyRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SafetyRefused';
  }
}

export interface SavedSafety { safety?: SafetyLevel; mode: string | null }

/** A reviewed batch checks the current chat inside the serialized command, after open. */
export interface SafetyReview { check(): Promise<void>; next?: boolean }

export interface SafetyDeskDeps {
  /** A card's provider, or null when there is no such session. */
  provider(cardId: string): SessionProvider | null;
  /** The app's own coordinators (the canvas agent, a project orchestrator): they have no level. */
  coordinator(cardId: string): boolean;
  saved(cardId: string): SavedSafety;
  save(cardId: string, patch: { safety?: SafetyLevel; mode?: string | null }): Promise<void>;
  /** The mode the provider's own configuration starts in (Codex: config.toml), or null. */
  own(provider: SessionProvider, cardId?: string): Promise<string | null>;
  /** Carries the level out on the session's engine; answers with its level and mode after. */
  apply(cardId: string, level: SafetyLevel, review?: SafetyReview): Promise<{ safety?: SafetyLevel; mode: string | null }>;
  /** A card's level changed: the canvas should hear of it. */
  changed?(): void;
}


/** Who a queued or scheduled run speaks for when it starts a session: the owner only when the
    owner queued it themselves (New session, "start after"); a run an agent, an orchestrator or
    anything else queued is an agent's, and is capped at Auto again when it starts. */
export function actorOfRun(by: string): SafetyActor {
  return by === 'owner' ? 'owner' : 'agent';
}

export class SafetyDesk {
  constructor(private readonly deps: SafetyDeskDeps) {}

  /** A new session's request as it really starts: the owner's as picked, anyone else's capped
      at Auto. `capped`: what was asked for, when it was more than the asker may have. */
  async start(req: NewSessionRequest, by: SafetyActor): Promise<{ req: NewSessionRequest; capped: SafetyLevel | null }> {
    const own = await this.deps.own(req.provider).catch(() => null);
    const answer = resolveStart({ provider: req.provider, safety: req.safety, mode: req.mode }, by, own);
    return { req: { ...req, safety: answer.safety, mode: answer.mode }, capped: answer.capped };
  }

  /** The level a session is at: the one saved for it, else the one its saved mode stands for. */
  async level(cardId: string): Promise<SafetyLevel> {
    const provider = this.deps.provider(cardId);
    if (provider === null) throw new SafetyRefused(`No session has the id ${cardId}.`);
    return levelOf(provider, this.deps.saved(cardId), await this.deps.own(provider, cardId).catch(() => null));
  }

  /** Moves a session to `level` for `by`. An agent's raise is refused, whoever it speaks for:
      raising needs the owner's own click. Lowering is always allowed. */
  async change(cardId: string, level: SafetyLevel, by: SafetyActor, review?: SafetyReview): Promise<SafetyLevel> {
    if (this.deps.provider(cardId) === null) throw new SafetyRefused(`No session has the id ${cardId}.`);
    if (this.deps.coordinator(cardId)) throw new SafetyRefused('This is one of Agent canvas’s own coordinators: it has no safety level to set.');
    const from = await this.level(cardId);
    if (!mayChange(from, level, by)) {
      throw new SafetyRefused(`${RAISE_REFUSED} This session stays at ${SAFETY_LABEL[from]}; ${SAFETY_LABEL[level]} was not applied.`);
    }
    // A legacy Codex chat can have Auto saved while running with full filesystem access.
    // An explicit owner pick must still bind the sandboxed preset.
    if (from === level && this.deps.saved(cardId).safety === level && by !== 'owner') return level;
    const after = await this.deps.apply(cardId, level, review);
    await this.deps.save(cardId, { safety: after.safety ?? level, ...(after.mode && this.deps.provider(cardId) !== 'acp' ? { mode: after.mode } : {}) });
    this.deps.changed?.();
    return after.safety ?? level;
  }

  /** Whether a mode saved for a chat may be put back when it opens: always for a chat from
      before levels (its mode is its level), else only when it fits the saved level, so a stale
      mode can never loosen a level that was picked later. */
  async restorable(cardId: string, mode: string): Promise<boolean> {
    const provider = this.deps.provider(cardId);
    const saved = this.deps.saved(cardId);
    if (provider === null || saved.safety === undefined) return true;
    return modeAllowed(provider, saved.safety, mode);
  }
}
