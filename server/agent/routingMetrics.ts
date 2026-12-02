export type FollowKind = 'steering' | 'reuse' | 'retry' | 'other' | 'status';
export interface RoutingFailure { origin: string | null; project: string; action: 'create_chat' | 'continue_chat'; reason: 'self' | 'scope' | 'arguments' | 'previous' | 'upstream' | 'permission' | 'busy' | 'rejected' }
export interface Incident extends RoutingFailure { at: number; delivery?: string; worker?: string }
export type WaitCause = 'capacity' | 'approval' | 'other';
export interface WaitSample { dependency: number; ready: number; unknown: number; causes: Record<WaitCause, number>; destination: string }
export interface DailyDetail {
  follow: Record<FollowKind, number>;
  waits: number; dependency: number; ready: number; unknown: number;
  longest?: { ms: number; destination: string; cause: WaitCause };
}
export const detail = (): DailyDetail => ({ follow: { steering: 0, reuse: 0, retry: 0, other: 0, status: 0 }, waits: 0, dependency: 0, ready: 0, unknown: 0 });

/** Only reasons from the routing handlers cross into telemetry. Tool errors may include paths or user text. */
export function rejectionReason(action: RoutingFailure['action'], message: string): RoutingFailure['reason'] {
  if (message.startsWith('Bad arguments for ')) return 'arguments';
  const prefix = action + ' failed: ';
  if (!message.startsWith(prefix)) return 'rejected';
  const reason = message.slice(prefix.length);
  if (reason.startsWith('A project orchestrator cannot message itself.')) return 'self';
  if (['Choose a worker chat from project_chats in this project.', 'Choose a plan in this project.', 'Choose a checkout belonging to this project.'].includes(reason)) return 'scope';
  if (reason.startsWith('The original assignment plan:')) return 'previous';
  if (reason.startsWith('No chat has the id ') && reason.endsWith('project_chats lists them.')) return 'upstream';
  if (reason.includes('is not free: it is waiting for its owner (a permission request)')) return 'permission';
  if (reason.includes('is not free: it is working.') || reason.startsWith('This worker is active or open in another app.')) return 'busy';
  return 'rejected';
}
