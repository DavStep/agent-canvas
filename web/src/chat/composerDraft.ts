// Only editor payloads survive panel changes, in memory. No chat transcript,
// subscriber or IPC callback is retained for a closed composer.
import type { FileRef } from '../../../shared/attachments.ts';
import type { ImageRef } from '../../../shared/chat.ts';

export interface Draft { worker?: import('../../../shared/projectConversations.ts').ProjectChoice; noteId?: string; text: string; images: ImageRef[]; files: FileRef[] }
export interface FailedSend { draft: Draft; reason: string; queued?: boolean }
const empty = (): Draft => ({ text: '', images: [], files: [] });
const hasContent = (d: Draft) => !!(d.noteId || d.text || d.images.length || d.files.length);
interface Snapshot { draft: Draft; pending: boolean; failed: FailedSend[] }
const editors = new Map<string, ComposerDraft>();
// Only closed, settled drafts are evictable. Leave room for all six 5 MiB images
// in a single send, including base64 expansion and the data URL headers.
const closed = new Map<string, number>();
const MAX_CLOSED = 20;
const MAX_IMAGE_CHARS = 42 * 1024 * 1024;

export function composerDraft(id: string): ComposerDraft {
  return editors.get(id) ?? new ComposerDraft(id);
}

class ComposerDraft {
  private state: Snapshot = { draft: empty(), failed: [], pending: false };
  private listeners = new Set<() => void>();
  constructor(private id: string) {}
  read = () => this.state;
  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    this.retain();
    return () => {
      this.listeners.delete(notify);
      this.retain();
    };
  };
  private retain() {
    closed.delete(this.id);
    if (this.listeners.size || this.state.pending) {
      editors.set(this.id, this);
      return;
    }
    const { draft, failed } = this.state;
    if (!failed.length && !hasContent(draft)) {
      editors.delete(this.id);
      return;
    }
    // A failed send may also be the visible draft. Charge each payload once.
    const drafts = new Set([draft, ...failed.map(f => f.draft)]);
    let size = 0;
    for (const item of drafts) for (const image of item.images) size += image.dataUrl.length;
    editors.set(this.id, this);
    closed.set(this.id, size);
    let total = 0;
    for (const chars of closed.values()) total += chars;
    for (const [id, chars] of closed) {
      if (closed.size <= MAX_CLOSED && total <= MAX_IMAGE_CHARS) break;
      closed.delete(id);
      editors.delete(id);
      total -= chars;
    }
  }
  private publish(next: Snapshot) {
    this.state = next;
    this.retain();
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
  reject(sent: Draft, reason: string, queued = false) {
    const { draft, failed } = this.state;
    this.publish({ pending: false, draft: hasContent(draft) ? draft : sent, failed: [...failed, { draft: sent, reason, ...(queued && { queued }) }] });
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
