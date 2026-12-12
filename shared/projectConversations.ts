import type { AgentConnection } from './agentConnection.ts';
import type { Provider } from './chat.ts';

/** The main thread in older sessions files has no profile key. */
export interface ProjectConversation {
  id: string; folder: string; connection: AgentConnection; profile?: string;
  /** A named subscription profile's adapter (an ACP agent id): the conversation runs on that login. */
  agent?: string;
  /** The orchestrator moved to another subscription and goes on in this conversation (Switch
      subscription). This one stays readable, and is no longer the project's orchestrator. */
  continuedIn?: string;
  /** A later primary was registered for another path to the same checkout. */
  superseded?: true;
  /** The original registry key when an existing checkout alias was reconciled. */
  registeredFolder?: string;
}

export function historicalOrchestrator(chat: ProjectConversation): boolean {
  return chat.continuedIn !== undefined || chat.superseded === true;
}

export function primaryOrchestrator(chat: ProjectConversation): boolean {
  return !chat.profile && !historicalOrchestrator(chat);
}

/** An orchestrator moved from one subscription to another (the canvas agent: slot 'canvas'; a
    project's: its folder). `carried`: 'transcript' when the conversation went on with its whole
    history, 'brief' when a handoff brief started it on the other login. */
export interface OrchestratorSwitch {
  slot: string; from: string; to: string; at: number;
  fromName: string; toName: string; carried: 'transcript' | 'brief';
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
