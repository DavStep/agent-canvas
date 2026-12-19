// ACP config values select a model. Some select an automatic policy whose resolved model
// the provider reports separately, in a turn update or the session's own native history.
import os from 'node:os';
import path from 'node:path';
import type * as acp from '@agentclientprotocol/sdk';
import type { AcpAgentConfig } from '../../../shared/acp.ts';
import { readWindow } from '../../adapter/transcript.ts';
import type { AcpRecord } from './records.ts';

export function reported(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim() || value.length > 160 ||
    /^(?:auto(?:matic)?|default|recommended)(?:\s*\(.*\))?$|^<.*>$/i.test(value.trim())) return null;
  return value.trim();
}

export function sessionConfig(options: acp.SessionConfigOption[] | null | undefined, claude: boolean) {
  const model = options?.find(o => o.category === 'model' && o.type === 'select');
  if (model?.type !== 'select') return null;
  const choice = model.options.flatMap(o => 'group' in o ? o.options : [o]).find(o => o.value === model.currentValue);
  let active = reported(model.currentValue);
  // claude-agent-acp puts the SDK's resolved default in the default row's description.
  if (claude && !active && model.currentValue === 'default' && choice?.description &&
      /^(?:claude-[\w.-]+|(?:Claude )?(?:Opus|Sonnet|Haiku|Fable) \d+(?:\.\d+)+)$/i.test(choice.description)) active = choice.description;
  const effort = options?.find(o => o.category === 'thought_level' && o.type === 'select');
  return { selector: model.currentValue, active, effort: effort?.type === 'select' ? reported(effort.currentValue) : null };
}

export function childConfig(update: acp.SessionUpdate) {
  const meta = update._meta?.claudeCode;
  return typeof meta === 'object' && meta !== null && 'parentToolUseId' in meta && !!meta.parentToolUseId;
}

export function claudeTranscriptPath(record: AcpRecord, agent: AcpAgentConfig | undefined, env: Record<string, string>) {
  if (!agent || path.basename(agent.command) !== 'claude-agent-acp' || !/^[a-f0-9-]{36}$/i.test(record.sessionId)) return null;
  const home = agent.env.CLAUDE_CONFIG_DIR ?? env.CLAUDE_CONFIG_DIR ?? path.join(env.HOME ?? os.homedir(), '.claude');
  if (!path.isAbsolute(home) || !path.isAbsolute(record.cwd)) return null;
  const project = record.cwd.replace(/[^a-zA-Z0-9]/g, '-');
  return path.join(home, 'projects', project, record.sessionId + '.jsonl');
}

export async function claudeTranscriptModel(record: AcpRecord, agent: AcpAgentConfig | undefined, env: Record<string, string>) {
  const file = claudeTranscriptPath(record, agent, env);
  if (!file) return null;
  const lines = (await readWindow(file).catch(() => '')).split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    let row;
    try { row = JSON.parse(lines[i]!); } catch { continue; }
    if (row?.type !== 'assistant' || row.sessionId !== record.sessionId || row.isSidechain || row.agentId || row.parentToolUseId || row.parent_tool_use_id) continue;
    const model = reported(row.message?.model);
    const at = Date.parse(row.timestamp);
    if (model && Number.isFinite(at)) return { model, effort: reported(row.perTurnEffort) ?? reported(row.effort), at };
  }
  return null;
}
