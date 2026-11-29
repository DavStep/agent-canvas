// The director's model upgrade: a small fast Claude model reads what the voice is about to say and
// picks, for each clause, which thing on screen it is about. The page matches names first
// (web/src/voice/director.ts) and asks this only when the owner turned it on; its answers win
// over the name matcher for a moment. The transcript of a reply arrives seconds before it is
// heard, so the model's delay mostly disappears into that gap.
//
// Adapted from voicestage by snek-git, used with permission (voicestage/director.py, there on
// OpenAI's Decisions API; here one Haiku call per reply with the app's own Claude sign-in, as the
// open-threads judge does). See NOTICE.
import { internalSessionOptions } from '../engines/claude/internalSession.ts';
import type { Options, SdkLike, SDKUserMessage } from '../engines/claude/sdk.ts';
import type { DirectorAnswer, DirectorRequest } from '../../shared/voice.ts';
import { JUDGE_MODEL } from '../threads/judge.ts';

/** The highlight follows what is being said now: a later answer is of no use. */
const TIMEOUT_MS = 8_000;
const MAX_ITEMS = 120;
const MAX_CLAUSES = 12;

const SYSTEM = `You pick what a voice assistant is talking about. You get the things on the owner's screen (each with a key and a name) and the clauses of what the assistant is saying. For each clause, answer the key of the one thing it names or clearly means, or null when it is about none of them or several. Never guess: null is better than a wrong pick.`;

const SCHEMA = {
  type: 'object',
  properties: { picks: { type: 'array', items: { type: ['string', 'null'] } } },
  required: ['picks'],
  additionalProperties: false,
};

export function directorPrompt(req: DirectorRequest): string {
  const items = req.items.slice(0, MAX_ITEMS).map((i) => `- ${i.key} (${i.kind}): ${i.name}`).join('\n');
  const clauses = req.clauses.slice(0, MAX_CLAUSES).map((c, n) => `${n + 1}. ${c}`).join('\n');
  return `On screen:\n${items}\n\nThe assistant has said: "${req.script.slice(-600)}"\n\nClauses to place, in order:\n${clauses}\n\nAnswer {"picks": [...]} with one key or null per clause.`;
}

/** The model's picks, kept only where they name a key that is on screen; one per clause. */
export function readPicks(value: unknown, req: DirectorRequest): (string | null)[] {
  let v = value;
  if (typeof v === 'string') {
    try { v = JSON.parse(v); } catch { v = null; }
  }
  const raw = (v as { picks?: unknown } | null)?.picks;
  const keys = new Set(req.items.map((i) => i.key));
  return req.clauses.map((_, n) => {
    const pick = Array.isArray(raw) ? raw[n] : null;
    return typeof pick === 'string' && keys.has(pick) ? pick : null;
  });
}

async function* onePrompt(text: string): AsyncGenerator<SDKUserMessage> {
  yield { type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null };
}

export interface DirectorOptions { sdk: SdkLike; cwd: string; env?: Record<string, string>; model?: string }

export function createDirector(opts: DirectorOptions): (req: DirectorRequest) => Promise<DirectorAnswer> {
  return async (req) => {
    const started = Date.now();
    const none = (): DirectorAnswer => ({ picks: req.clauses.map(() => null), ms: Date.now() - started });
    if (req.items.length === 0 || req.clauses.length === 0) return none();
    const options: Options = {
      model: opts.model ?? JUDGE_MODEL,
      systemPrompt: SYSTEM,
      tools: [], settingSources: [], ...internalSessionOptions(), maxTurns: 3, cwd: opts.cwd,
      ...(opts.env ? { env: opts.env } : {}),
      outputFormat: { type: 'json_schema', schema: SCHEMA },
    };
    const q = opts.sdk.query({ prompt: onePrompt(directorPrompt(req)), options });
    const timer = setTimeout(() => { try { q.close(); } catch { /* closed */ } }, TIMEOUT_MS);
    try {
      for await (const message of q) {
        if (message.type !== 'result') continue;
        if (message.subtype !== 'success' || message.is_error) return none();
        return { picks: readPicks(message.structured_output ?? message.result, req), ms: Date.now() - started };
      }
      return none();
    } catch {
      return none(); // signed out, offline: the name matcher carries on alone
    } finally {
      clearTimeout(timer);
      try { q.close(); } catch { /* closed */ }
    }
  };
}
