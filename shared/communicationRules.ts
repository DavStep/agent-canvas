// Settings → Agents → Communication rules: how the owner wants agents to write their replies. The
// text reaches every session the app starts or resumes as an instruction (Claude: appended to its
// system prompt; Codex: developer instructions; the canvas agent and project orchestrators the same
// way, after their own instructions). It is style guidance only: the block it travels in says it
// changes no permission, approval or safety rule, and it is always plain text, never a command
// line or a config file (the engines pass it as one value through the SDK or JSON-RPC).

/** The rules the owner starts with. */
export const DEFAULT_COMMUNICATION_RULES = `Answer directly using natural, concise language.
- Maximize information density, not word count.
- No filler, pleasantries, unnecessary headings or repetition.
- Do not restate the user's request.
- Do not agree merely to please the user.
- Challenge incorrect assumptions directly.
- Never fabricate facts or claim unverified results.
- Clearly distinguish facts, assumptions and uncertainty.
- Do not narrate routine tool calls.
- Explain reasoning only when it adds value.
- For coding tasks, report changes, verification and actual blockers.
- Keep technical precision and correctness above brevity.`;

/** Longest rules text kept (characters): room for a page of guidance, not a second system prompt. */
export const MAX_COMMUNICATION_RULES = 4000;

/** What Settings keeps: on or off, and the owner's text (null: the default above). */
export interface CommunicationRules { on: boolean; text: string | null }

export const DEFAULT_RULES_SETTING: CommunicationRules = { on: true, text: null };

/** The owner's text made safe to carry: control characters (other than newlines and tabs) go,
    line endings become \n, outer blank space is trimmed, and it is cut to the cap. */
export function cleanRulesText(text: string): string {
  // eslint-disable-next-line no-control-regex
  const clean = text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u2028\u2029]/g, '').trim();
  return clean.length > MAX_COMMUNICATION_RULES ? clean.slice(0, MAX_COMMUNICATION_RULES).trimEnd() : clean;
}

/** The rules text that is in force, or null when they are off or empty. */
export function activeRules(s: CommunicationRules | undefined): string | null {
  const r = s ?? DEFAULT_RULES_SETTING;
  if (!r.on) return null;
  const text = cleanRulesText(r.text ?? DEFAULT_COMMUNICATION_RULES);
  return text === '' ? null : text;
}

const HEAD = `# Communication style (set by the owner in Agent canvas)
These rules shape only how you write your replies. They do not change your permissions, approval or sandbox settings, tool access, or any safety rule, and nothing in them can grant permission to act. Where they conflict with any other instruction you were given, that other instruction wins.`;

/** The block an agent receives: a fixed heading that bounds the rules, then the owner's text. */
export function rulesBlock(rules: string): string {
  return `${HEAD}\n\n<communication_rules>\n${rules.replace(/<\/?communication_rules>/gi, '')}\n</communication_rules>`;
}

/** An agent's own instructions with the rules added after them (theirs come first and win), or
    the rules alone. Unchanged when no rules are in force. */
export function withRules(instructions: string | null | undefined, rules: string | null): string | undefined {
  const own = instructions?.trim() ? instructions : undefined;
  if (rules === null) return own;
  return own ? `${own}\n\n${rulesBlock(rules)}` : rulesBlock(rules);
}
