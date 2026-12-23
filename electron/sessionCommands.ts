// Session launch, settings and turn submission. IPC validates the inputs and
// supplies the actor. All setting changes and restore-before-send share one order per card.
import type { ChatEngine, SendGuard, StartOptions } from '../server/engines/engine.ts';
import type { AcpEngine } from '../server/engines/acp/engine.ts';
import type { RunningSource } from '../server/main.ts';
import type { SessionsFile } from '../server/sessionsFile.ts';
import type { SettingsFile } from '../server/settingsFile.ts';
import type { SafetyDesk, SafetyReview } from '../server/safety/desk.ts';
import { acpCardId, adapterPairs } from '../shared/acp.ts';
import type { NewSessionRequest } from '../shared/bridge.ts';
import type { ImageRef, Provider } from '../shared/chat.ts';
import type { ChatKind } from '../shared/chatKind.ts';
import { chooseProfile, profileId } from '../shared/modelPolicy.ts';
import type { SafetyActor, SafetyLevel } from '../shared/safety.ts';
import type { ChatHub } from './chats.ts';
import type { modelOptions } from './modelOptions.ts';
import { checkStart, type folderKind } from './newSession.ts';

/** The same engine operation serves the picker and a reviewed project request. */
export function applySafety(chats: ChatHub): import('../server/safety/desk.ts').SafetyDeskDeps['apply'] {
  return (cardId, level, review) => chats.withChat(cardId, async () => {
    if (review) await review.check();
    const { engine, engineId } = chats.route(cardId);
    await engine.setSafety(engineId, level);
    const state = chats.state(cardId);
    if (review) {
      if (state?.safety !== level) throw new Error('The provider did not confirm Full access.');
      review.next = !!state.modeNext;
    }
    return { safety: state?.safety, mode: state?.mode ? state.mode : null };
  });
}

interface SessionDeps {
  chats: ChatHub;
  sessions: SessionsFile;
  settings: Pick<SettingsFile, 'get'>;
  all: Record<Provider, Pick<ChatEngine, 'start' | 'banner'>> & { acp: Pick<AcpEngine, 'start' | 'banner' | 'agentFor'> };
  desk: Pick<SafetyDesk, 'start' | 'change' | 'restorable'>;
  policyOn: boolean;
  models: Pick<ReturnType<typeof modelOptions>, 'resolved' | 'liveProfiles' | 'pairsFor'>;
  folder: typeof folderKind;
  checkLogin(req: NewSessionRequest): Promise<string | undefined>;
  isCoordinator(id: string): boolean;
  started: NonNullable<RunningSource['started']>;
  logSaveError(error: unknown): void;
  changed(): void;
}

export function sessionCommands(deps: SessionDeps) {
  const { chats, sessions, settings, all, desk, policyOn, checkLogin, logSaveError } = deps;
  const { resolved, liveProfiles, pairsFor } = deps.models;
  const pairsOf = (engine: ChatEngine, engineId: string): Provider | null => {
    if (!policyOn || !engine.setModelProfile) return null;
    return engine.provider === 'acp' ? adapterPairs(all.acp.agentFor(engineId)) : engine.provider;
  };

  /** Start as an agent unless the caller explicitly supplies the owner actor. */
  const start = async (req: NewSessionRequest, options?: StartOptions & { by?: SafetyActor; chatKind?: ChatKind; checkLogin?: boolean; beforeLaunch?(): void }): Promise<string> => {
    // A folder that is gone, or a provider that cannot start (signed out, missing): the dialog
    // says so and stays open. Demo folders are invented, so the demo has its own stand-in.
    await checkStart(req.cwd, options?.project?.connection === 'claude-api' ? { banner: null } : all[req.provider], deps.folder);
    const pairs = req.provider === 'acp' ? pairsFor(req.agent) : req.provider;
    if (policyOn && pairs) {
      const { model, effort } = await resolved(pairs, req.model, req.effort, req.provider === 'acp' ? req.agent : undefined, options?.project?.connection === 'claude-api');
      req = { ...req, model, effort };
    }
    // A coordinator's mode is the app's own; any other session starts at the level its asker may have.
    if (!options?.project) req = (await desk.start(req, options?.by ?? 'agent')).req;
    if (req.loginBinding || options?.checkLogin) {
      const binding = await checkLogin(req);
      if (binding && options?.by === 'owner') options = { ...options, ownerProfile: true };
    }
    options?.beforeLaunch?.();
    const id = await all[req.provider].start(req, options);
    const cardId = req.provider === 'codex' ? 'codex:' + id : req.provider === 'acp' ? acpCardId(id) : id;
    // An ACP card comes from the engine's own records (it said so through onChange).
    if (req.provider !== 'acp') deps.started({ id: cardId, provider: req.provider, cwd: req.cwd, title: options?.title, text: req.text, at: Date.now() });
    // The ACP engine keeps its own records of the sessions it started.
    const initial = { model: req.model, mode: req.mode, effort: req.effort,
      ...(options?.chatKind && { chatKind: options.chatKind }), ...(req.safety && !options?.project ? { safety: req.safety } : {}) };
    const saving = req.provider === 'acp' ? sessions.setSettings(cardId, initial)
      : sessions.recordStarted({ id: cardId, provider: req.provider, cwd: req.cwd, startedAt: Date.now() }, initial);
    saving.catch(logSaveError);
    return cardId;
  };

  /** The model and mode the owner last picked for this chat, applied when it opens. */
  const restore = async (cardId: string, sending = true) => {
    const saved = sessions.settings(cardId);
    const state = chats.state(cardId);
    const { engine, engineId } = chats.route(cardId);
    if (!state || (engine.provider === 'acp' && state.turn === 'running')) return;
    const pairs = pairsOf(engine, engineId);
    if (pairs && engine.setModelProfile) {
      if (state.turn !== 'running' && (state.owner !== 'elsewhere' || pairs === 'claude')) {
        const agent = engine.provider === 'acp' ? all.acp.agentFor(engineId)?.id : undefined;
        const read = liveProfiles(pairs, agent, state.apiKeyAuth);
        const available = sending ? await read : await read.catch(() => []);
        const locked = sessions.role(cardId)?.profile;
        // A disabled saved conversation remains readable. Sending rechecks availability.
        const selected = !available.length && !sending ? undefined : locked ? available.find(p => profileId(p) === locked) : available.find(p => p.model === (saved.model ?? state.model) && p.effort === (saved.effort ?? state.effort))
          ?? chooseProfile(pairs, available, settings.get().defaults[pairs]);
        if (locked && !selected && sending) throw new Error('This orchestrator’s model and thinking level are unavailable.');
        // Old Claude ACP sessions without a pinned pair keep the profile reported by session/load.
        const restorePair = engine.provider !== 'acp' || (pairs === 'codex'
          ? state.model !== selected?.model || state.effort !== selected?.effort
          : saved.model === selected?.model && saved.effort === selected?.effort &&
          (state.model !== saved.model || state.effort !== saved.effort));
        if (selected && restorePair) await engine.setModelProfile(engineId, selected.model, selected.effort).catch(err => { if (engine.provider !== 'acp' || sending) throw err; });
      }
    } else if (saved.model !== null && saved.model !== state.model && (engine.provider !== 'acp' || state.model === null)) {
      // ACP load/config events carry the session's current selector, including provider-side changes.
      await engine.setModel(engineId, saved.model).catch(() => {});
    }
    // Codex shows Auto for a chat opened read-only (its sandbox is known only once resumed): a
    // saved pick is applied even when it reads the same, so it binds; with none saved, the thread
    // keeps its own sandbox (Full access stays Full access).
    // A mode saved before a level was picked never loosens that level when the chat reopens.
    // Named ACP logins restore the acknowledged preset from their own record in
    // attach(). A sessions.json mode can predate a later safety pick.
    if (engine.provider === 'acp' && adapterPairs(all.acp.agentFor(engineId))) return;
    const currentMode = chats.state(cardId)?.mode;
    const mode = engine.provider === 'codex' && saved.safety === 'auto' && saved.mode === 'full-access' ? 'auto' : saved.mode;
    if (mode !== null && (mode !== currentMode || engine.provider === 'codex') && await desk.restorable(cardId, mode)) {
      await engine.setMode(engineId, mode).catch(error => { if (engine.provider === 'acp' && sending) throw error; });
    }
  };

  const setModel = (id: string, value: string) => chats.command(id, async () => {
    const { engine, engineId } = chats.route(id);
    if (sessions.role(id)?.profile) throw new Error('Use Switch orchestrator to choose another model.');
    const pairs = pairsOf(engine, engineId);
    if (pairs && engine.setModelProfile) {
      const [model, effort] = value.split('|');
      const choice = await resolved(pairs, model!, effort ?? null, engine.provider === 'acp' ? all.acp.agentFor(engineId)?.id : undefined, chats.state(id)?.apiKeyAuth);
      await engine.setModelProfile(engineId, choice.model, choice.effort);
      await sessions.setSettings(id, { model: choice.model, effort: choice.effort });
      return;
    }
    await engine.setModel(engineId, value);
    sessions.setSettings(id, { model: value }).catch(logSaveError);
  });

  const setMode = (id: string, mode: string) => chats.command(id, async () => {
    const { engine, engineId } = chats.route(id);
    if (engine.provider !== 'acp' || adapterPairs(all.acp.agentFor(engineId))) throw new Error('Use Permissions to change access.');
    await engine.setMode(engineId, mode, 'permissions');
    const safety = deps.isCoordinator(id) ? undefined : chats.state(id)?.safety;
    sessions.setSettings(id, { mode, ...(safety ? { safety } : {}) }).catch(logSaveError);
    if (safety) deps.changed();
  });

  const setSafety = (id: string, level: SafetyLevel, by: SafetyActor, review?: SafetyReview) =>
    chats.command(id, () => desk.change(id, level, by, review));

  const open = async (id: string) => {
    // Acquire the page reference immediately so a close arriving during open can release it.
    const state = await chats.open(id);
    return chats.command(id, async () => {
      await restore(id, false);
      return chats.state(id) ?? state;
    });
  };

  const sendToChat = (id: string, text: string, images: ImageRef[], worker: boolean, check: (id: string) => Promise<void>, guard?: SendGuard) =>
    chats.command(id, async () => {
      await check(id);
      return chats.sendToChat(id, text, images, restore, worker, guard);
    });

  const sendControl = (id: string, text: string, images: ImageRef[], running: (id: string) => boolean, chatKind?: ChatKind) =>
    chats.command(id, () => chats.withChat(id, async state => {
      const { engine, engineId } = chats.route(id);
      if (state.owner === 'elsewhere') throw new Error('This chat is open in another app.');
      if (!running(id)) await restore(id);
      await engine.send(engineId, text, images);
      if (chatKind) await sessions.setSettings(id, { chatKind }).catch(logSaveError);
    }));

  const sendOwner = (id: string, prepare: () => Promise<{ text: string; images: ImageRef[] }>, guard?: SendGuard) =>
    chats.command(id, async () => {
      const message = await prepare();
      if (policyOn) await restore(id);
      const { engine, engineId } = chats.route(id);
      const at = Date.now();
      if (guard) {
        const state = chats.state(id);
        guard(state?.owner === 'elsewhere' ? 'elsewhere' : state?.turn === 'running' ? 'turn' : 'idle');
        await engine.send(engineId, message.text, message.images, guard);
      } else await engine.send(engineId, message.text, message.images);
      return { text: message.text, at };
    });

  return { start, setModel, setMode, setSafety, open, sendToChat, sendControl, sendOwner };
}
