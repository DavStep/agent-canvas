// The AG-UI bridge's channel names, shared by main (electron/agui.ts) and the preload, which
// bundles this file: no imports here.
export const AGUI_CHANNELS = {
  event: 'agui:event',
  snapshot: 'agui:snapshot',
  report: 'agui:report',
  answer: 'agui:answer',
} as const;
