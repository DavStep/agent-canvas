// ~/.agent-canvas/settings.json: the owner's new-session defaults (model and thinking level per
// provider) and the models each provider's menus list. Written atomically (0600); a damaged file
// is moved aside and the defaults start empty. Without a file (demo mode) it lives in memory only.
// "Open at login" is not kept here: macOS keeps the login item itself.
import { acpAgentProblem, type AcpAgentConfig } from '../shared/acp.ts';
import { isAgentConnection, parseBackendKey } from '../shared/agentConnection.ts';
import type { AppSettings, SessionDefaults, SettingsPatch } from '../shared/bridge.ts';
import type { Provider } from '../shared/chat.ts';
import { DEFAULT_RULES_SETTING, MAX_COMMUNICATION_RULES } from '../shared/communicationRules.ts';
import { isSafetyLevel } from '../shared/safety.ts';
import { loadJson, saveJsonAtomic } from './persist.ts';

/** What the file keeps: ACP agents as configured (main adds what was found on this Mac). */
export type StoredSettings = Omit<AppSettings, 'openAtLogin' | 'agentKeys' | 'acpAgents' | 'acpPresets' | 'modelCatalog' | 'modelCatalogErrors'> & { acpAgents: AcpAgentConfig[] };
type SettingsData = Omit<StoredSettings, 'agentConnection' | 'acpAgents'> & {
  version: 1; agentConnection?: StoredSettings['agentConnection']; acpAgents?: AcpAgentConfig[];
};

const PROVIDERS: Provider[] = ['claude', 'codex'];
const NONE: SessionDefaults = { model: null, effort: null };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNullableString = (v: unknown): boolean => v === null || typeof v === 'string';
const isDefaults = (v: unknown): boolean => isRecord(v) && isNullableString(v.model) && isNullableString(v.effort);
const isShown = (v: unknown): boolean => v === null || (Array.isArray(v) && v.every((x) => typeof x === 'string'));

const isRules = (v: unknown): boolean => isRecord(v) && typeof v.on === 'boolean'
  && (v.text === null || (typeof v.text === 'string' && v.text.length <= MAX_COMMUNICATION_RULES));

function isSettingsData(v: unknown): v is SettingsData {
  return isRecord(v) && v.version === 1 && isRecord(v.defaults) && isRecord(v.shownModels)
    && (v.hiddenBackends === undefined || (Array.isArray(v.hiddenBackends) && v.hiddenBackends.every(isAgentConnection)))
    && (v.agentConnection === undefined || isAgentConnection(v.agentConnection))
    && (v.agentProfile === undefined || (typeof v.agentProfile === 'string' && parseBackendKey(`claude-login|${v.agentProfile}`) !== null))
    && (v.modelPermissions === undefined || (isRecord(v.modelPermissions)
      && Object.entries(v.modelPermissions).every(([p, ids]) => (p === 'claude' || p === 'codex')
        && Array.isArray(ids) && ids.length > 0 && ids.every(id => typeof id === 'string'))))
    && (v.acpAgents === undefined || (Array.isArray(v.acpAgents) && v.acpAgents.every((a) => acpAgentProblem(a) === null)))
    && (v.limitReset === undefined || v.limitReset === 'ask' || v.limitReset === 'continue')
    && (v.animateDockIcon === undefined || typeof v.animateDockIcon === 'boolean')
    && (v.composerSuggestions === undefined || typeof v.composerSuggestions === 'boolean')
    && (v.cleanAnswers === undefined || typeof v.cleanAnswers === 'boolean')
    && (v.communicationRules === undefined || isRules(v.communicationRules))
    && PROVIDERS.every((p) => isDefaults((v.defaults as Record<string, unknown>)[p]) && isShown((v.shownModels as Record<string, unknown>)[p]));
}

export const EMPTY_SETTINGS: StoredSettings = { agentConnection: 'claude-login', defaults: { claude: NONE, codex: NONE }, shownModels: { claude: null, codex: null }, acpAgents: [], limitReset: 'ask', animateDockIcon: true, cleanAnswers: true, composerSuggestions: true, communicationRules: DEFAULT_RULES_SETTING };

export class SettingsFile {
  /** Saves run one after another, each writing the latest data. */
  private chain: Promise<void> = Promise.resolve();

  private constructor(private readonly file: string | null, private data: SettingsData) {}

  static async load(file: string | null): Promise<SettingsFile> {
    const empty: SettingsData = { version: 1, ...EMPTY_SETTINGS };
    return new SettingsFile(file, file === null ? empty : await loadJson(file, empty, isSettingsData));
  }

  get(): StoredSettings {
    return { ...(isSafetyLevel(this.data.newChatSafety) && { newChatSafety: this.data.newChatSafety }),
      ...(this.data.hiddenBackends && { hiddenBackends: this.data.hiddenBackends }), agentConnection: this.data.agentConnection ?? 'claude-login', ...(this.data.agentProfile && { agentProfile: this.data.agentProfile }), defaults: this.data.defaults, shownModels: this.data.shownModels, modelPermissions: this.data.modelPermissions, acpAgents: this.data.acpAgents ?? [], limitReset: this.data.limitReset ?? 'ask', animateDockIcon: this.data.animateDockIcon ?? true,
      composerSuggestions: this.data.composerSuggestions ?? true, cleanAnswers: this.data.cleanAnswers ?? true, communicationRules: this.data.communicationRules ?? DEFAULT_RULES_SETTING };
  }

  /** Only the providers the patch names change; openAtLogin is not this file's. */
  update(patch: SettingsPatch): Promise<void> {
    if (patch.newChatSafety === undefined && !patch.hiddenBackends && !patch.defaults && !patch.shownModels && !patch.agentConnection && patch.agentProfile === undefined && !patch.acpAgents && !patch.modelPermissions && !patch.limitReset && patch.animateDockIcon === undefined
      && patch.composerSuggestions === undefined && patch.cleanAnswers === undefined && patch.communicationRules === undefined) return Promise.resolve();
    this.chain = this.chain.catch(() => {}).then(async () => {
      const profile = patch.agentProfile !== undefined ? patch.agentProfile : patch.agentConnection ? null : this.data.agentProfile ?? null;
      const newChatSafety = patch.newChatSafety === undefined ? this.data.newChatSafety : patch.newChatSafety;
      const next: SettingsData = {
        ...(isSafetyLevel(newChatSafety) && { newChatSafety }),
        version: 1,
        ...((patch.hiddenBackends ?? this.data.hiddenBackends) && { hiddenBackends: patch.hiddenBackends ?? this.data.hiddenBackends }),
        agentConnection: patch.agentConnection ?? this.get().agentConnection,
        // A connection picked by itself leaves the profile; a profile comes with its connection.
        ...(profile ? { agentProfile: profile } : {}),
        defaults: { ...this.data.defaults, ...patch.defaults },
        shownModels: { ...this.data.shownModels, ...patch.shownModels },
        ...(patch.modelPermissions || this.data.modelPermissions ? {
          modelPermissions: { ...this.data.modelPermissions, ...patch.modelPermissions },
        } : {}),
        // A file that never had ACP agents keeps its shape until one is added.
        ...(patch.acpAgents !== undefined || this.data.acpAgents !== undefined ? { acpAgents: patch.acpAgents ?? this.get().acpAgents } : {}),
        // Kept only once chosen: a file without it reads Ask.
        ...(patch.limitReset ?? this.data.limitReset ? { limitReset: patch.limitReset ?? this.data.limitReset } : {}),
        // Kept only once turned off or on again: a file without it animates.
        ...((patch.animateDockIcon ?? this.data.animateDockIcon) !== undefined ? { animateDockIcon: patch.animateDockIcon ?? this.data.animateDockIcon } : {}),
        // Kept only once changed: a file without them shows clean answers and sends the default rules.
        ...((patch.composerSuggestions ?? this.data.composerSuggestions) !== undefined ? { composerSuggestions: patch.composerSuggestions ?? this.data.composerSuggestions } : {}),
        ...((patch.cleanAnswers ?? this.data.cleanAnswers) !== undefined ? { cleanAnswers: patch.cleanAnswers ?? this.data.cleanAnswers } : {}),
        ...((patch.communicationRules ?? this.data.communicationRules) !== undefined ? { communicationRules: patch.communicationRules ?? this.data.communicationRules } : {}),
      };
      if (this.file !== null) await saveJsonAtomic(this.file, next);
      this.data = next;
    });
    return this.chain;
  }
}
