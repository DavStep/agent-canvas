import type { ApprovalAnswer } from '../../shared/chat.ts';
import type { OwnerAsk } from '../browser/offer.ts';

type Ask = (card: string, question: OwnerAsk) => Promise<ApprovalAnswer>;
export type ProjectDecision = 'allow' | 'deny' | 'timeout' | 'unavailable';

export const consentProblem = {
  timeout: 'The 90-second approval expired without an answer. Ask the owner to review a fresh request in the requesting chat.',
  unavailable: 'The approval could not be completed. Check that the requesting chat is still active before requesting again.',
};

// Withdraw the card when the tool stops waiting. A late click must never
// appear to approve a request that already returned to the agent.
export async function projectApproval(ask: Ask, card: string, title: string, detail: string, info?: OwnerAsk['info']): Promise<ProjectDecision> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  let dismissed = false;
  try {
    const expired = new Promise<'timeout'>(resolve => {
      timer = setTimeout(() => resolve('timeout'), 90_000).unref();
    });
    const answer = await Promise.race([expired, ask(card, {
      title, info, detail: detail + '\n\nExpires unanswered in 90 seconds.', alwaysLabel: null,
      signal: controller.signal, onDismiss: () => { dismissed = true; },
    })]);
    if (answer === 'timeout') return answer;
    if (dismissed || answer === 'allowAlways') return 'unavailable';
    return answer;
  } catch {
    return 'unavailable';
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
