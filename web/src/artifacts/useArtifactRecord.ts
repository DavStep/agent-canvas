import { useCallback, useEffect, useMemo, useState } from 'react';
import type { CommentThread, CommentAnchor, SessionArtifacts } from '../../../shared/artifacts.ts';
import type { ArtifactsApi } from './context.ts';
import { artifactsBridge } from './store.ts';

const clean = (err: unknown): string => (err as Error).message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');

export function useArtifactRecord(sessionId: string, sessionName: string, rev: number | undefined, includeFiles: boolean) {
  const [record, setData] = useState<SessionArtifacts | null>(null);
  // A newly selected chat may reuse item and question IDs while its read is pending.
  const data = record?.sessionId === sessionId ? record : null;
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);


  // Read when opened, and again when main says the session's artifacts changed.
  useEffect(() => {
    if (rev === undefined) { setData(null); return; }
    let live = true;
    artifactsBridge()?.get(sessionId, includeFiles).then(
      (got) => { if (live) { setData(got); setError(null); } },
      (err: unknown) => { if (live) setError(clean(err)); },
    );
    return () => { live = false; };
  }, [sessionId, rev, includeFiles]);

  const setThreads = useCallback((comments: CommentThread[]) => setData((d) => (d ? { ...d, comments } : d)), []);
  const api = useMemo<ArtifactsApi>(() => {
    const bridge = artifactsBridge();
    const need = () => { if (!bridge) throw new Error('Comments are not available here.'); return bridge; };
    return {
      sessionId, sessionName, threads: data?.comments ?? [],
      comment: async (anchor: CommentAnchor, text: string, draft?: boolean) => { const r = await need().comment({ sessionId, text, anchor, draft }); setThreads(r.comments); setNote(r.note); },
      editReviewDraft: async (id, text) => { setThreads(await need().editReviewDraft(sessionId, id, text)); },
      sendReview: async entries => { const r = await need().sendReview(sessionId, entries); setThreads(r.comments); setNote(r.note); },
      reply: async (thread, text) => { const r = await need().comment({ sessionId, text, thread }); setThreads(r.comments); setNote(r.note); },
      resolve: async (thread, resolved) => { setThreads(await need().resolve(sessionId, thread, resolved)); },
      remove: async (thread) => { setThreads(await need().remove(sessionId, thread)); },
    };
  }, [sessionId, sessionName, data?.comments, setThreads]);

  // What a comment's sending said, for a moment.
  useEffect(() => {
    if (note === null) return;
    const timer = setTimeout(() => setNote(null), 6000);
    return () => clearTimeout(timer);
  }, [note]);

  return { data, error, note, api };
}
