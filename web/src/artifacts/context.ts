// What the open viewer's parts share: the session, its comment threads, and how a comment is made.
import { createContext, useContext } from 'react';
import type { CommentAnchor, CommentThread } from '../../../shared/artifacts.ts';

export interface ArtifactsApi {
  sessionId: string;
  /** How the session is named in a thread ("Claude", "Codex", the agent's name). */
  sessionName: string;
  threads: readonly CommentThread[];
  /** Keeps a new thread on `anchor` and sends it to the session; resolves with what to tell the owner. */
  comment(anchor: CommentAnchor, text: string): Promise<void>;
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
