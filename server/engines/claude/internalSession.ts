import { randomUUID } from 'node:crypto';

// Claude publishes a live PID file even when persistSession is false. Reserve an
// application-specific UUIDv8 prefix so any reader can identify a helper from
// its first write, including one started by a different Agent Canvas process.
const HELPER_PREFIX = 'aca5ca11-7e57-8';

export function internalSessionOptions() {
  return { persistSession: false, sessionId: HELPER_PREFIX + randomUUID().slice(HELPER_PREFIX.length) };
}

export function isInternalClaudeSession(id: string): boolean {
  return id.startsWith(HELPER_PREFIX);
}
