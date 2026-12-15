import { holdsTurn } from '../shared/attention.ts';
import { splitFiles } from '../shared/attachments.ts';
import { hasPendingAsk, supportsSteering, type ImageRef } from '../shared/chat.ts';
import type { SessionView } from '../shared/types.ts';
import type { AttachmentStore } from '../server/agent/taskAttachments.ts';
import type { SendGuard } from '../server/engines/engine.ts';
import { NotYet } from '../server/runs/scheduler.ts';
import type { RunStore } from '../server/runs/store.ts';
import type { ChatHub } from './chats.ts';

export function chatMessages(chats: ChatHub, card: (id: string) => SessionView | undefined,
  store: RunStore, attachments: Pick<AttachmentStore, 'keepImages'>) {
  // Check again inside the engine, after login, settings, attachments and provider attach.
  // Only a pre-submission refusal may put an item back in the queue automatically.
  function guard(id: string, intent: 'steer' | 'followUp' | 'send'): SendGuard {
    const turn = chats.turn(id);
    const provider = chats.route(id).engine.provider;
    return destination => {
      const state = chats.state(id);
      const view = card(id);
      const { engine, engineId } = chats.route(id);
      const busy = engine.busy().find(b => b.sessionId === engineId);
      if (!state || state.provider !== provider || engine.provider !== provider || (view && view.provider !== provider))
        throw new Error('The chat provider changed. Reopen the chat to send.');
      if (destination === 'unavailable') throw new NotYet('This turn cannot be steered.');
      if (hasPendingAsk(state) || (view && holdsTurn(view)) || (busy && busy.reason !== 'turn'))
        throw new NotYet('Waiting for your answer.');
      // Keep the existing owner-only external Codex queue and Claude alongside paths.
      if (intent === 'send' && destination === 'elsewhere') return;
      if (state.owner === 'elsewhere' || destination === 'elsewhere' || view?.owner === 'elsewhere')
        throw new NotYet('This chat is open in another app.');
      if (intent === 'steer') {
        if (!turn || turn !== chats.turn(id) || destination !== 'turn' || state.steeringUnavailable || !supportsSteering(provider))
          throw new NotYet('Steering unavailable. The message stays queued.');
      } else if (destination === 'turn' || busy || state.turn === 'running') {
        throw new NotYet('The chat is working.');
      }
    };
  }

  async function queue(id: string, message: { text: string; images: ImageRef[] }, noteId?: string) {
    const { text, files } = splitFiles(message.text);
    const kept = await attachments.keepImages(message.images);
    if (kept.length !== message.images.length) throw new Error('Could not keep all attached images.');
    const run = store.queue({ target: { kind: 'session', id }, after: [], message: true, by: 'owner',
      prompt: text, attachments: kept, composer: { ...(noteId && { noteId }), ...(files.length && { files }) } });
    try { await store.flush(); }
    catch (err) {
      // A failed enqueue must not leave both a live run and a Retry draft.
      if (store.run(run.id)?.state === 'waiting') store.apply({ type: 'cancelRun', id: run.id }, 'owner');
      else return; // Already claimed by the scheduler, which owns recovery from here.
      throw err;
    }
  }
  return { guard, queue };
}
