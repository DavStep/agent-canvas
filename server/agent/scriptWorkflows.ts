import { submissionKey } from '../../shared/operations.ts';
import type { ChatState } from '../../shared/chat.ts';
import type { ScriptWorkflow } from '../../shared/scriptWorkflow.ts';
import type { TaskUpdate } from '../engines/engine.ts';

// The project's npm banner identifies the package even when the worker uses a worktree.
// The script emits these exact headings around its synchronous, checked release stages.
const entry = /^(?:cd\s+(?:"[^"$`]+"|'[^']+'|[\w./~-]+)\s*&&\s*)?(?:[\w./-]+\/)?npm (?:run|run-script) release(?::(?:production|play))?(?: --(?: [\w./:=+-]+)*)?$/;
const banner = /^> idle-wizard@\S+ release(?::(?:production|play))?(?:\s|$)/m;
const milestones = new Map([
  ['discord release-start notice', 'Post Discord start notice'],
  ['git push', 'Push to GitHub'], ['github release checks', 'Verify GitHub checks'],
  ['spacetimedb maincloud publish', 'Publish Maincloud'],
  ['cloudflare pages production deploy', 'Publish Cloudflare Pages'],
  ['vercel staged artifact deploy', 'Stage Vercel deployment'], ['vercel artifact promotion', 'Promote Vercel deployment'],
  ['discord dev-logs updates', 'Post Discord completion changelog'],
]);
const play = /^Google Play [\w.-]+ track upload and verification$/;

type Candidate = { chat: string; assignmentId?: string; lastHeading?: string; folder: string; at: number; tail: string; recognized: boolean };
export class ScriptWorkflows {
  private candidates = new Map<string, Candidate>();
  private runs = new Map<string, ScriptWorkflow>();
  constructor(saved: ScriptWorkflow[]) {
    for (const run of saved.slice(-96)) {
      if (!run || typeof run.id !== 'string' || typeof run.chat !== 'string' || typeof run.folder !== 'string' ||
        !Number.isFinite(run.at) || !Array.isArray(run.steps) || !['running','done','failed','interrupted'].includes(run.status) ||
        !run.steps.every(s => s && typeof s.title === 'string' && ['working','done','failed','interrupted'].includes(s.state))) continue;
      if (run.status === 'running') this.finish(run, 'interrupted');
      this.runs.set(run.id, run);
    }
  }
  views() { return [...this.runs.values()]; }
  private finish(run: ScriptWorkflow, status: Exclude<ScriptWorkflow['status'], 'running'>) {
    run.status = status;
    for (const s of run.steps) if (s.state === 'working') s.state = status;
  }
  update(chat: string, u: TaskUpdate, state: ChatState) {
    if (u.op === 'meta' && u.patch.turn === 'idle') {
      let changed = false;
      for (const [id, candidate] of this.candidates) {
        if (candidate.chat !== chat) continue;
        this.candidates.delete(id);
        const run = this.runs.get(id);
        if (run?.status === 'running') { this.finish(run, 'interrupted'); changed = true; }
      }
      return changed;
    }
    const item = u.op === 'upsert' && u.item.kind === 'tool' && u.item.tool === 'command' ? u.item : undefined;
    const chunk = u.op === 'append' && u.field === 'output' ? u : undefined;
    if (!item && !chunk) return false;
    const id = JSON.stringify([chat, (item ?? chunk)!.id]);
    let candidate = this.candidates.get(id);
    if (!candidate) {
      if (!item || !entry.test(item.target.trim()) || / (?:--dry-run|--help|-h)(?: |$)/.test(item.target)) return false;
      const prompt = state.items.findLast(i => i.kind === 'user' && i.at <= item.at && !i.queued && !i.questionAnswers);
      const assignmentId = prompt?.kind === 'user' ? submissionKey(prompt.text) : undefined;
      candidate = { chat, assignmentId, at: item.at, folder: state.cwd, tail: '', recognized: false };
      this.candidates.set(id, candidate);
    }
    const end = item && ['done','denied','failed'].includes(item.status);
    // A terminal upsert usually replays the full output. Merge by stage title so
    // duplicate snapshots and trimmed output cannot duplicate or erase a milestone.
    const output = chunk ? candidate.tail + chunk.chunk : item?.output ?? '';
    const lines = output.split(/\r?\n/);
    candidate.tail = end ? '' : (lines.pop() ?? '').slice(-256);
    candidate.recognized ||= banner.test(output);
    let changed = false;
    if (candidate.recognized) {
      let run = this.runs.get(id);
      if (!run) {
        run = { id, chat, folder: candidate.folder, assignmentId: candidate.assignmentId, at: candidate.at, status: 'running', steps: [] };
        this.runs.set(id, run); changed = true;
        if (this.runs.size > 96) this.runs.delete(this.runs.keys().next().value!);
      }
      const lastStage = run.steps.at(-1);
      let active = lastStage?.state === 'working' ? lastStage : undefined;
      const replayThrough = item && candidate.lastHeading ? lines.lastIndexOf(candidate.lastHeading) : -1;
      for (const line of lines.slice(replayThrough + 1)) {
        if (!line.startsWith('==> ')) continue;
        candidate.lastHeading = line;
        const stage = line.slice(4);
        const title = milestones.get(stage) ?? (play.test(stage) ? 'Submit to Google Play' : undefined);
        const previous = title && run.steps.find(s => s.title === title);
        if (previous) continue;
        if (active) { active.state = 'done'; active = undefined; changed = true; }
        if (title) { active = { title, state: 'working' }; run.steps.push(active); changed = true; }
      }
      if (end) {
        const status = item.status === 'done' && (item.exitCode === null || item.exitCode === 0) ? 'done' : 'failed';
        if (run.status !== status || active) { this.finish(run, status); changed = true; }
      }
    }
    if (end) this.candidates.delete(id);
    return changed;
  }
}
