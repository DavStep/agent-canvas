import { holdsTurn } from '../shared/attention.ts';
import { assignmentMessage, requestedWorker } from '../shared/projectConversations.ts';
import type { QueuedRun } from '../shared/runs.ts';
import { splitFiles, withFiles } from '../shared/attachments.ts';
import { hasPendingAsk, supportsSteering, type ImageRef } from '../shared/chat.ts';
import type { SessionView } from '../shared/types.ts';
import type { AttachmentStore } from '../server/agent/taskAttachments.ts';
import type { SendGuard } from '../server/engines/engine.ts';
import { NotYet } from '../server/runs/scheduler.ts';
import type { RunStore } from '../server/runs/store.ts';
import type { ChatHub } from './chats.ts';

// Keep attachments and routing outside the editable prompt. Only the original owner
// submission supplied a note ID, which is revalidated against the board at delivery.
export function composerMessage(composer: NonNullable<QueuedRun['composer']>, prompt: string) {
  const body = composer.noteBody ? [`[Canvas note ${composer.noteId}]`, prompt, composer.noteBody].filter(Boolean).join('\n\n') : prompt;
  return (composer.workerHeader ?? '') + withFiles(composer.provider, body, composer.files ?? []);
}

export function chatMessages(chats: ChatHub, card: (id: string) => SessionView | undefined,
  store: RunStore, attachments: Pick<AttachmentStore, 'keepImages'>, reviewing: (id: string) => boolean = () => false) {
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
      if (reviewing(id) || hasPendingAsk(state) || (view && holdsTurn(view)) || (busy && busy.reason !== 'turn'))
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

  async function queue(id: string, message: { text: string; images: ImageRef[] }, noteId?: string, snapshot?: string) {
    const provider = chats.route(id).engine.provider;
    const worker = requestedWorker(message.text);
    const header = worker && assignmentMessage(worker, '');
    const workerHeader = header && message.text.startsWith(header) ? header : '';
    const raw = message.text.slice(workerHeader.length);
    const { text, files } = splitFiles(raw);
    let prompt = files.length ? text : raw;
    const marker = `[Canvas note ${noteId}]\n\n`;
    const noteBody = snapshot?.slice(marker.length);
    if (noteId) {
      if (!noteBody || !prompt.startsWith(marker) || !prompt.endsWith(noteBody))
        throw new Error('The attached note changed. Check it before queueing.');
      prompt = prompt.slice(marker.length, -noteBody.length).trim();
    }
    const kept = await attachments.keepImages(message.images);
    if (kept.length !== message.images.length) throw new Error('Could not keep all attached images.');
    const run = store.queue({ target: { kind: 'session', id }, after: [], message: true, by: 'owner',
      prompt, attachments: kept, composer: { provider, ...(noteId && { noteId, noteBody }),
        ...(workerHeader && { workerHeader }), ...(files.length && { files }) } });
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
