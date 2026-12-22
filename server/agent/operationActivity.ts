import { assignmentPrompt } from './assignmentPrompt.ts';
import { ScriptWorkflows } from './scriptWorkflows.ts';
import type { ScriptWorkflow } from '../../shared/scriptWorkflow.ts';
import type { ChatState } from '../../shared/chat.ts';
import { recordedMainAction } from '../../shared/mainActions.ts';
import { submissionKey, isOperation, operationTitle, type OperationRef, type RequestActivity } from '../../shared/operations.ts';
import { declaredOutcome, openQuestion } from '../../shared/outcome.ts';
import { createDebouncedSave, loadJson, saveJsonAtomic } from '../persist.ts';
import type { TaskUpdate } from '../engines/engine.ts';

const MAX = 512;
type File = { requests: RequestActivity[]; workflows?: ScriptWorkflow[] };

/** Short display records only. Never retains a chat, opens history, or subscribes to token deltas. */
export class OperationActivity {
  private current = new Map<string, OperationRef>();
  private workerSteps = new Map<string, { key: string; label: string }>();
  private readonly save = createDebouncedSave(async () => {
    if (this.file) await saveJsonAtomic(this.file, { requests: [...this.records.values()], workflows: this.workflows.views() });
  }, 250);
  private constructor(private file: string | null, private records: Map<string, RequestActivity>, private changed: () => void, readonly workflows: ScriptWorkflows) {}

  static async open(file: string | null, changed: () => void) {
    const data = file ? await loadJson<File>(file, { requests: [] }, (v): v is File => !!v && Array.isArray((v as File).requests)) : { requests: [] };
    const rows = data.requests.filter(r => isOperation(r) && Number.isFinite(r.at) && typeof r.word === 'string'
      && ['active','pending','needs_you','failed','blocked','done','skipped'].includes(r.state) && (r.activity === undefined || typeof r.activity === 'string')).slice(-MAX);
    // A crash cannot leave an unconfirmed tool or turn showing as still running.
    for (const row of rows) if (row.state === 'active') Object.assign(row, { state: 'pending', word: 'Last seen working', activity: undefined });
    return new OperationActivity(file, new Map(rows.map(r => [r.id, r])), changed, new ScriptWorkflows(Array.isArray(data.workflows) ? data.workflows : []));
  }

  request(chat: string) { return this.current.get(chat); }
  views() { return [...this.records.values()]; }
  step(worker: string, key: string) {
    const step = this.workerSteps.get(worker);
    return step?.key === key ? step.label : undefined;
  }
  flush() { return this.save.flush(); }

  update(chat: string, u: TaskUpdate, state: ChatState, interrupted: boolean, parent: (key: string) => OperationRef | undefined) {
    if (this.workflows.update(chat, u, state)) { this.save.schedule(); this.changed(); }
    const action = u.op === 'upsert' && u.item.kind === 'tool' ? recordedMainAction(u.item) : undefined;
    if (!(action || u.op === 'upsert' && ['user','approval','question'].includes(u.item.kind)
      || u.op === 'upsert' && u.item.kind === 'assistant' && u.item.commentary && !u.item.streaming
      || u.op === 'upsert' && u.item.kind === 'notice' && u.item.level === 'error'
      || u.op === 'meta' && (u.patch.turn || u.patch.plan) || u.op === 'reset' && state.turn === 'running')) return;
    if (u.op === 'upsert' && u.item.kind === 'notice' && /^Not sent:/.test(u.item.text)) {
      const refused = this.records.get(JSON.stringify([chat, u.item.id]));
      if (refused) {
        this.records.set(refused.id, { ...refused, state: 'failed', word: 'Did not start', activity: u.item.text.slice(0, 240) });
        if (this.current.get(chat)?.id === refused.id) this.current.delete(chat);
        this.save.schedule(); this.changed();
      }
      return;
    }
    const user = assignmentPrompt(state.items);
    if (user?.kind !== 'user') return;
    if (action && u.op === 'upsert' && u.item.at < user.at) return;
    const key = submissionKey(user.text);
    const id = JSON.stringify([chat, user.id]);
    const prior = this.current.get(chat);
    if (prior?.chat === chat && prior.id !== id) {
      const previous = this.records.get(prior.id);
      if (previous && ['active','needs_you'].includes(previous.state)) {
        this.records.set(previous.id, { ...previous, state: 'pending', word: 'Outcome unknown', activity: undefined });
        this.save.schedule();
        this.changed();
      }
    }
    const currentPlan = state.plan?.filter(s => s.status === 'inProgress').map(s => s.step).join(' · ');
    const commentary = state.turn === 'running' && state.items.findLast(i => i.kind === 'assistant' && i.commentary && i.at >= user.at);
    // Commentary often opens with checks already completed and closes with what is
    // happening now. A recorded in-progress plan step takes precedence over prose.
    const lastSentence = commentary && commentary.kind === 'assistant'
      ? commentary.text.trim().split(/(?<=[.!?])\s+(?=[A-Z\p{Lu}])/u).at(-1) : undefined;
    const label = state.turn === 'running' ? (currentPlan || lastSentence || '').slice(0, 240) : undefined;
    if (key) {
      const root = parent(key);
      const record = root && this.records.get(root.id);
      if (action && record && !record.mainAction) {
        this.records.set(record.id, { ...record, mainAction: action });
        this.save.schedule(); this.changed();
      }
      if (root && state.turn === 'running') this.current.set(chat, { id: root.id, chat: root.chat, title: root.title, ...(root.boardAction && { boardAction: root.boardAction }), via: key });
      else this.current.delete(chat);
      const old = this.workerSteps.get(chat);
      if (label && (old?.key !== key || old.label !== label)) {
        this.workerSteps.set(chat, { key, label }); this.changed();
      } else if (!label && this.workerSteps.delete(chat)) this.changed();
      return;
    }
    this.workerSteps.delete(chat);
    const old = this.records.get(id);
    const root = old ?? { id, title: operationTitle(user.text), chat, at: user.at };
    const open = state.items.findLast(i => i.at >= user.at && (i.kind === 'approval' || i.kind === 'question') && i.status === 'pending');
    const final = state.turn === 'idle' && state.items.findLast(i => i.at >= user.at && i.kind === 'assistant' && !i.commentary);
    const verdict = final && final.kind === 'assistant' ? declaredOutcome(final.text) : null;
    const blocked = verdict?.kind === 'blocked';
    const question = final && final.kind === 'assistant' ? openQuestion(final.text) : null;
    const loss = state.items.at(-1);
    const failed = interrupted || loss?.kind === 'notice' && loss.level === 'error';
    const stopped = loss?.kind === 'notice' && /^Stopped\b/i.test(loss.text);
    const running = state.turn === 'running' || u.op === 'upsert' && u.item.kind === 'user';
    let status: RequestActivity['state'] = 'pending', word = 'Outcome unknown';
    if (failed) { status = 'failed'; word = 'Interrupted'; }
    else if (stopped) { status = 'skipped'; word = 'Stopped'; }
    else if (open || question) { status = 'needs_you'; word = 'Needs you'; }
    else if (running) { status = 'active'; word = 'Working'; }
    else if (blocked) { status = 'blocked'; word = 'Blocked'; }
    else if (final) { status = 'done'; word = 'Done'; }
    const reason = open?.kind === 'approval' ? open.title : open?.kind === 'question' ? open.questions[0]?.text
      : failed && loss?.kind === 'notice' ? loss.text : question || (blocked && verdict.body) || label;
    const row: RequestActivity = { mainAction: old?.mainAction ?? action, id, title: root.title, chat, at: root.at, state: status, word, activity: reason?.slice(0, 240) || undefined };
    this.current.set(chat, { id, title: root.title, chat });
    if (old && old.state === row.state && old.word === row.word && old.activity === row.activity && old.mainAction === row.mainAction) return;
    this.records.set(id, row);
    if (this.records.size > MAX) {
      const oldest = [...this.records.values()].find(r => r.state !== 'active' && r.state !== 'needs_you') ?? this.records.values().next().value!;
      this.records.delete(oldest.id);
      if (this.current.get(oldest.chat)?.id === oldest.id) this.current.delete(oldest.chat);
    }
    this.save.schedule();
    this.changed();
  }
}
