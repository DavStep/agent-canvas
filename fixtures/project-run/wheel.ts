// This same-origin fixture substitutes DOM messages for Electron's guest IPC.
import { guestBoardWheel, RUN_WHEEL_ARM, RUN_WHEEL_DELTA } from '../../shared/runWheel.ts';

const arm = guestBoardWheel(delta => {
  frameElement?.dispatchEvent(Object.assign(new Event('ipc-message'), { channel: RUN_WHEEL_DELTA, args: [delta] }));
});
window.addEventListener('message', e => {
  if (e.source === top && e.origin === location.origin && e.data?.channel === RUN_WHEEL_ARM) arm(e.data.gesture);
});
