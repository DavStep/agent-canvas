import type { AgentConnection } from './agentConnection.ts';
import type { Provider } from './chat.ts';

/** The main thread in older sessions files has no profile key. */
export interface ProjectConversation {
  id: string; folder: string; connection: AgentConnection; profile?: string;
  /** A named subscription profile's adapter (an ACP agent id): the conversation runs on that login. */
  agent?: string;
}
export interface ProjectChoice {
  provider: Provider;
  connection?: AgentConnection;
  model: string;
  effort: string;
  label: string;
  reason?: string;
  /** A saved conversation can still be opened to read its history when its connection is unavailable. */
  chat?: string;
  main?: boolean;
  /** Runs on a named subscription profile through its adapter (an ACP agent id). */
  agent?: string;
  /** The login it runs on, as the owner knows it ("Claude · Work"). */
  account?: string;
}

export type WorkerPick = Pick<ProjectChoice, 'provider' | 'model' | 'effort'>;

/** Visible in the owner's submitted message and understood on either provider's project turn. */
export function assignmentMessage(pick: WorkerPick, task: string) {
  return `Worker for this task: ${pick.provider} / ${pick.model} / ${pick.effort}\n\n${task}`;
}
export function requestedWorker(text: string): WorkerPick | undefined {
  const match = /^Worker for this task: (claude|codex) \/ ([\w.-]+) \/ ([\w-]+)\n/.exec(text);
  return match ? { provider: match[1] as Provider, model: match[2]!, effort: match[3]! } : undefined;
}
