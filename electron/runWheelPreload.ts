// Sandboxed, isolated guest world. No bridge or IPC capability is exposed to the page.
import { ipcRenderer } from 'electron';
import { guestBoardWheel, RUN_WHEEL_ARM, RUN_WHEEL_DELTA } from '../shared/runWheel.ts';

const arm = guestBoardWheel(delta => ipcRenderer.sendToHost(RUN_WHEEL_DELTA, delta));
ipcRenderer.on(RUN_WHEEL_ARM, (_event, gesture: number | null) => arm(gesture));
