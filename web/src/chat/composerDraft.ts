// Only the editor payload survives a pending delivery across panel changes. No chat transcript,
// subscriber or IPC callback is retained for a closed composer.
import type { FileRef } from '../../../shared/attachments.ts';
import type { ImageRef } from '../../../shared/chat.ts';

export interface Draft { worker?: import('../../../shared/projectConversations.ts').ProjectChoice; noteId?: string; text: string; images: ImageRef[]; files: FileRef[] }
export interface FailedSend { draft: Draft; reason: string }
const empty = (): Draft => ({ text: '', images: [], files: [] });
const hasContent = (d: Draft) => !!(d.noteId || d.text || d.images.length || d.files.length);
interface Snapshot { draft: Draft; pending: boolean; failed: FailedSend[] }
const editors = new Map<string, ComposerDraft>();

export function composerDraft(id: string): ComposerDraft {
  return editors.get(id) ?? new ComposerDraft(id);
}

class ComposerDraft {
  private state: Snapshot = { draft: empty(), failed: [], pending: false };
  private listeners = new Set<() => void>();
  constructor(private id: string) {}
  read = () => this.state;
  subscribe = (notify: () => void) => {
    editors.set(this.id, this);
    this.listeners.add(notify);
    return () => {
      this.listeners.delete(notify);
      if (!this.listeners.size && !this.state.pending && !this.state.failed.length) this.release();
    };
  };
  private release() {
    if (editors.get(this.id) === this) editors.delete(this.id);
  }
  private publish(next: Snapshot) {
    this.state = next;
    if (!this.listeners.size && !next.pending && !next.failed.length && !hasContent(next.draft)) this.release();
    else editors.set(this.id, this);
    this.listeners.forEach(notify => notify());
  }
  edit(patch: Partial<Draft>) {
    const { draft, failed } = this.state;
    this.publish({ ...this.state, draft: { ...draft, ...patch }, failed: failed.filter(f => f.draft !== draft) });
  }
  begin(retry?: FailedSend): Draft | null {
    const { draft, failed, pending } = this.state;
    if (pending || (retry && !failed.includes(retry))) return null;
    const sent = retry?.draft ?? draft;
    if (!sent.noteId && !sent.text.trim() && !sent.images.length && !sent.files.length) return null;
    this.publish({ pending: true, draft: sent === draft ? empty() : draft, failed: failed.filter(f => f.draft !== sent) });
    return sent;
  }
  reject(sent: Draft, reason: string) {
    const { draft, failed } = this.state;
    this.publish({ pending: false, draft: hasContent(draft) ? draft : sent, failed: [...failed, { draft: sent, reason }] });
  }
  confirm(sessionId?: string | void) {
    const { draft, failed } = this.state;
    if (sessionId && sessionId !== this.id && (hasContent(draft) || failed.length)) {
      // The first send opens a newly created session. Take any subsequent typing there too.
      const target = composerDraft(sessionId);
      const current = target.read();
      const occupied = hasContent(current.draft);
      target.publish({ ...current, draft: occupied ? current.draft : draft, failed: [...current.failed, ...failed,
        ...(occupied && hasContent(draft) ? [{ draft, reason: 'Draft from the opening message' }] : [])] });
      this.publish({ pending: false, draft: empty(), failed: [] });
    } else this.publish({ ...this.state, pending: false });
  }
}
