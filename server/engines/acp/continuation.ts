import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { submissionKey } from '../../../shared/operations.ts';
import { answerBody } from '../../../shared/outcome.ts';
import { infraResult } from '../../../shared/chatKind.ts';
import { TEXT_MAX, type AcpRecord } from './records.ts';

// Before Continue carried a marker, Claude ACP recorded the original assignment,
// a synthetic interruption and the new prompt in the same native session. Require
// the entire sequence, including the ACP record's own prompt time. Never open an
// agent for this migration or retain its transcript in the result store.
export async function legacyContinuation(file: string, record: AcpRecord, key: string, since: number) {
  const { lastPrompt, lastPromptAt } = record;
  if (record.manualStop || record.activePrompt || !lastPromptAt || lastPromptAt <= since
    || lastPrompt !== 'Your previous turn was interrupted. Continue where you left off.'
    || (!record.interruption && !record.outcome)) return;
  const size = (await stat(file)).size;
  if (!size || size > 16 * 1024 * 1024) return;
  const input = createReadStream(file, { end: size - 1 });
  const lines = createInterface({ input, crlfDelay: Infinity });
  let marked = false, cut = false, attempt = '', answer = '';
  try {
    for await (const line of lines) {
      if (!line.trim()) continue;
      const row = JSON.parse(line);
      if (row.sessionId !== record.sessionId || row.isMeta || row.isSidechain || row.agentId || row.parentToolUseId || row.parent_tool_use_id) continue;
      if (row.type !== 'user' && row.type !== 'assistant') continue;
      const content = row.message?.content;
      const text = typeof content === 'string' ? content : Array.isArray(content)
        ? content.flatMap(b => b?.type === 'text' && typeof b.text === 'string' ? [b.text] : []).join('\n') : '';
      if (row.type === 'assistant') {
        if (attempt) answer = row.message.stop_reason === 'end_turn' ? text : '';
        continue;
      }
      if (!text && Array.isArray(content) && content.every(b => b?.type === 'tool_result')) continue;
      const at = Date.parse(row.timestamp);
      if (!marked) {
        marked = submissionKey(text) === key && at >= since;
        continue;
      }
      if (text === '[Request interrupted by user]' && !cut) { cut = true; continue; }
      if (!cut || text !== lastPrompt || !/^[a-f0-9-]{36}$/i.test(row.uuid) || !Number.isFinite(at)) return;
      cut = false;
      attempt = Math.abs(at - lastPromptAt) <= 2000 ? row.uuid : '';
      answer = '';
    }
  } finally { input.destroy(); }
  if (cut || !attempt) return;
  const result = { key: attempt, at: lastPromptAt, legacyPrompt: lastPrompt };
  if (record.interruption) {
    if (record.interruption.at >= lastPromptAt) return { ...result, outcome: 'interrupted' as const };
    return;
  }
  if (!record.outcome || !answer || !record.lastAnswer || answerBody(answer).slice(0, TEXT_MAX) !== record.lastAnswer
    || record.updatedAt < lastPromptAt || record.openQuestion) return;
  const report = infraResult({ state: 'idle', need: null, lastAnswer: answer, outcome: record.outcome });
  // The ACP outcome already accounts for the turn's tools. A claim in
  // the transcript cannot independently upgrade it to a passing check.
  const trusted = report?.status === 'done' && report.checkPassed && record.outcome.kind !== 'verified' ? undefined : report;
  return { ...result, outcome: record.outcome.kind === 'blocked' ? 'blocked' as const : 'finished' as const,
    evidence: { outcome: record.outcome, completedAt: record.updatedAt, report: trusted } };
}
