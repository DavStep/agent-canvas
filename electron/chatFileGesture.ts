import type { ChatFileAction } from '../shared/chatFiles.ts';

// Single-use, like the Run controls. Only metadata is available without a real click.
export function chatFileGesture() {
  let clicked: string | undefined;
  window.addEventListener('click', event => {
    clicked = undefined;
    if (!event.isTrusted || !(event.target instanceof Element)) return;
    const key = event.target.closest<HTMLElement>('button[data-chat-file]')?.dataset.chatFile;
    clicked = key;
    setTimeout(() => { if (clicked === key) clicked = undefined; }, 0);
  }, true);
  return (session: string, item: string, file: string, action: ChatFileAction) => {
    const key = clicked;
    clicked = undefined;
    return key === JSON.stringify([session, item, file, action]);
  };
}
