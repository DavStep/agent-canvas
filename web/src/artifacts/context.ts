// What the open viewer's parts share: the session, its comment threads, and how a comment is made.
import { createContext, useContext } from 'react';
import type { CommentAnchor, CommentThread, ReviewSelection } from '../../../shared/artifacts.ts';

export interface ArtifactsApi {
  sessionId: string;
  /** How the session is named in a thread ("Claude", "Codex", the agent's name). */
  sessionName: string;
  threads: readonly CommentThread[];
  /** Keeps a thread on its anchor. A review draft waits for the owner's explicit send. */
  comment(anchor: CommentAnchor, text: string, draft?: boolean): Promise<void>;
  editReviewDraft(id: string, text: string | null): Promise<void>;
  sendReview(entries: ReviewSelection[]): Promise<void>;
  reply(thread: string, text: string): Promise<void>;
  resolve(thread: string, resolved: boolean): Promise<void>;
  remove(thread: string): Promise<void>;
}

export const ArtifactsContext = createContext<ArtifactsApi | null>(null);

export function useArtifactsApi(): ArtifactsApi {
  const api = useContext(ArtifactsContext);
  if (!api) throw new Error('outside the artifacts viewer');
  return api;
}
