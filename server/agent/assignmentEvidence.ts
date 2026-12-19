import fs from 'node:fs/promises';
import path from 'node:path';
import type { AssignmentEvidence } from '../../shared/types.ts';
import { infraResult } from '../../shared/chatKind.ts';
import { turnFacts, turnOutcome, type TurnStep } from '../../shared/outcome.ts';
import { MANIFEST_NAME, MAX_MANIFEST_BYTES, readManifest } from '../artifacts/manifest.ts';

export function assignmentEvidence(answer: string, steps: TurnStep[], completedAt: number): AssignmentEvidence | undefined {
  const outcome = turnOutcome(answer, steps);
  if (!outcome) return;
  const report = infraResult({ state: 'idle', need: null, lastAnswer: answer, outcome });
  // A verifier can check a revision without editing it. Preserve the answer-only
  // badge while recording its own command evidence for the verification step.
  if (report?.status === 'done' && report.checkPassed && outcome.kind !== 'verified' && !turnFacts(steps).checked) {
    // A summary line cannot overrule failed, missing or stale command evidence.
    return { completedAt, outcome };
  }
  if (!report && outcome.kind === 'answer' && turnFacts(steps).checked) {
    return { completedAt, outcome, report: { status: 'done', word: 'Checks passed', checkPassed: true } };
  }
  return { completedAt, outcome, ...(report && { report }) };
}

// A legacy manifest without an item ID must belong to this completion window, match the
// installed version, and name evidence this final answer actually links.
export async function walkthroughPassed(dir: string | undefined, finalId: string, answer: string, start: number, end: number, evidence: AssignmentEvidence) {
  if (!dir) return false;
  try {
    const file = path.join(dir, MANIFEST_NAME);
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.size > MAX_MANIFEST_BYTES) return false;
    const result = readManifest(await fs.readFile(file, 'utf8'));
    if (!result.ok) return false;
    const { itemId, checks, version, media } = result.manifest;
    const where = evidence.outcome.where;
    if (version && where?.at === 'installed' && where.version && where.version.replace(/^v/i, '') !== version.replace(/^v/i, '')) return false;
    const matches = itemId ? itemId === finalId : stat.mtimeMs >= start && stat.mtimeMs < end + 1000
      && where?.at === 'installed' && !!version && where.version?.replace(/^v/i, '') === version.replace(/^v/i, '')
      && media.some(m => answer.includes('/' + m.file + '>') || answer.includes('/' + m.file + ')'));
    return !!matches && checks.length > 0 && checks.every(c => c.status === 'pass');
  } catch { return false; }
}
