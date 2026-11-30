// The local address a session's command printed (a dev server's "Local: http://localhost:5173/"),
// which the Browser tab opens by itself. Only loopback http with a port qualifies, as the main
// process allows nothing else to open without the owner typing it.
import { TRIMMED } from '../../../server/engines/chatLog.ts';

import { firstLocal } from '../../../shared/localUrl.ts';
export { findLocalUrl, stripAnsi } from '../../../shared/localUrl.ts';

/** Characters of each output read again on the next look, so an address split across chunks
    (even inside its escape codes) is still found whole. */
const OVERLAP = 1024;

/**
 * Finds a session's local address as command output streams in: each look reads only what is
 * new in each output (plus a small overlap), never the whole output again, and the first address
 * found is kept for the session. An address that reaches the end of a still-running output waits
 * for the next chunk, which may continue it.
 *
 * Past the chat log's 256 KB cap the kept output stays about the same length while its content
 * moves, so progress is counted in characters ever streamed (outputDropped + the kept part), not
 * in the current length. The overlap read last time must still be where that count puts it;
 * otherwise the output was replaced (a final output over what streamed) and is read from the start.
 */
export class LocalUrlScanner {
  /** Per output: how many characters of it had streamed when it was read, its last OVERLAP
      characters then, and whether it had finished by then. */
  private readonly read = new Map<string, { total: number; tail: string; finished: boolean }>();
  private found: string | null = null;
  /** Characters examined so far (for tests). */
  charsRead = 0;

  scan(outputs: { id: string; output: string | null; status: string; outputDropped?: number }[]): string | null {
    if (this.found !== null) return this.found;
    for (const o of outputs) {
      const out = o.output ?? '';
      const dropped = o.outputDropped ?? 0;
      // Where the kept part starts: after the chat log's marker once it has dropped anything.
      const head = dropped > 0 && out.startsWith(TRIMMED) ? TRIMMED.length : 0;
      const total = dropped + out.length - head;
      const running = o.status === 'running' || o.status === 'waiting';
      const before = this.read.get(o.id);
      // Nothing new, unless it just finished: an address at its very end now counts.
      if (before && before.total === total && (running || before.finished)) continue;
      const from = before && total >= before.total ? this.resume(out, head, dropped, before) : 0;
      const text = out.slice(from);
      this.charsRead += text.length;
      this.read.set(o.id, { total, tail: out.slice(Math.max(head, out.length - OVERLAP)), finished: !running });
      const hit = firstLocal(text);
      if (hit && (!hit.atEnd || !running)) {
        this.found = hit.url;
        return hit.url;
      }
    }
    return null;
  }

  /** Where to read on from in `out`: the start of last time's overlap, if it is still there (as
      much of it as the cap kept), else 0 (replaced, so read it all). */
  private resume(out: string, head: number, dropped: number, before: { total: number; tail: string }): number {
    const end = head + before.total - dropped; // last look's end, in this output
    if (end < head) return head; // all of it dropped since: everything kept is new
    const start = end - before.tail.length;
    const from = Math.max(head, start);
    return out.slice(from, end) === before.tail.slice(from - start) ? from : 0;
  }
}
