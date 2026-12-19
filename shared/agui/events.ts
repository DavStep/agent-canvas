// The AG-UI events the canvas agent's runs stream to the page (docs/agui.md), with the protocol's
// own types from @ag-ui/core, and the bridge the page reaches them by (`window.canvasAgui`).
import { EventType, type BaseEvent, type JsonPatchOperation } from '@ag-ui/core';
import type { UiState } from './uiState.ts';

export { EventType };
export type { BaseEvent, JsonPatchOperation };

/** Any AG-UI event, loosely typed for the wire: its type and the protocol's own fields. */
export type AguiEvent = BaseEvent & Record<string, unknown>;

/** CUSTOM event names this app sends. */
export const CUSTOM = {
  /** Main asks the page to do something on screen and answer (`answer`): { id, action, args }. */
  request: 'ui.request',
  /** A canvas tool ran: { name, args, ok, text }. The page lights what it touched. */
  tool: 'canvas.tool',
} as const;

/** What a page request answers. */
export interface UiAnswer { text: string; isError: boolean }

/** The page's actions main may ask for. */
export const UI_ACTIONS = ['chat_flags', 'open_panel', 'close_panel', 'navigate_board', 'filter_board', 'light', 'stage'] as const;
export type UiAction = (typeof UI_ACTIONS)[number];

export interface UiRequest { id: string; action: UiAction; args: Record<string, unknown> }

export interface AguiBridge {
  /** Every event from now on; the state as it stands comes first as a STATE_SNAPSHOT. */
  onEvent(cb: (e: AguiEvent) => void): () => void;
  /** What the page shows changed (the owner's doing, or an agent patch enacted): a JSON patch. */
  report(patch: JsonPatchOperation[]): void;
  /** The answer to a ui.request. */
  answer(id: string, result: UiAnswer): void;
}


/** The state a STATE_SNAPSHOT carries. */
export type SnapshotState = UiState;
