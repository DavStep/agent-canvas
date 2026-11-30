// The browser agent (server/browser, docs/browser.md): what the page is told about a session's
// browser while an agent drives it, and the page's two controls over it (Stop, and letting the
// agent use it again). The live view is a picture and these plain facts: nothing here is markup
// or code, and nothing a driven page says is ever run in the app's own page.

/** The MCP server's name. Claude sees its tools as `mcp__canvas_browser__<tool>`. */
export const BROWSER_SERVER = 'canvas_browser';
/** A browser tool's name as Claude Code knows it. */
export const browserToolId = (name: string): string => `mcp__${BROWSER_SERVER}__${name}`;

/** What is driven: a web page in the agent's own headless Chromium, or a separate instance of
    Agent canvas itself (a demo with a throwaway profile, never the owner's running app). */
export type BrowserTarget = 'page' | 'app';

export type BrowserActionKind =
  | 'open' | 'click' | 'type' | 'press' | 'wait' | 'read' | 'screenshot' | 'record' | 'evaluate' | 'upload' | 'launch' | 'close' | 'resize';

/** A place in the frame, as fractions of its width and height (0–1). */
export interface BrowserPoint { x: number; y: number }
export interface BrowserBox { x: number; y: number; w: number; h: number }

/** The last thing the agent did, for the live view's caption and its pointer mark. */
export interface BrowserAction {
  /** Counts up per session: a new id is a new action (the pointer mark plays again). */
  id: number;
  at: number;
  kind: BrowserActionKind;
  /** In words, already trimmed: `Clicked "Greet"`, `Typed in "Name"`, `Opened localhost:5173`. */
  label: string;
  /** Where it clicked or typed, when it did so at a place. */
  point?: BrowserPoint;
  /** The element it acted on. */
  box?: BrowserBox;
  status: 'running' | 'done' | 'failed';
}

export type BrowserPhase =
  /** Chromium is being fetched (first use): `download` says how far. */
  | 'downloading'
  /** The browser or the app instance is starting. */
  | 'starting'
  /** An action is running, or one just ended. */
  | 'driving'
  /** Open, nothing running for a while. */
  | 'idle'
  /** An approval card waits in the session's chat (a site outside localhost, a script). */
  | 'asking'
  /** The owner pressed Stop: the browser is closed and the agent's calls are refused until the
      owner lets it use the browser again. */
  | 'stopped'
  /** Closed by the agent, or after a quiet spell. */
  | 'closed';

/** One session's browser, as the page shows it. Small: it is kept for every session that has one. */
export interface BrowserView {
  sessionId: string;
  phase: BrowserPhase;
  target: BrowserTarget | null;
  url: string | null;
  title: string | null;
  recording: boolean;
  action: BrowserAction | null;
  /** Bytes of the Chromium download, while `phase` is 'downloading'. */
  download: { received: number; total: number } | null;
  /** The Agent canvas instance being driven: the version it reports, and which build it is. */
  app: { version: string | null; build: 'installed' | 'packaged' | 'dev' } | null;
  /** The driven page's size in CSS pixels. */
  viewport: { width: number; height: number } | null;
  /** What waits on the owner, while `phase` is 'asking'. */
  asking: string | null;
  at: number;
}

/** A frame of the live view: a JPEG. */
export interface BrowserFrame { sessionId: string; data: Uint8Array; width: number; height: number; at: number }

/** `window.canvasBrowser` (electron/preload.cts). */
export interface BrowserBridge {
  /** Every session's browser now, then each change. Sessions with no browser are absent. */
  onViews(cb: (views: Record<string, BrowserView>) => void): () => void;
  /** Frames of one session's browser while it is watched; the returned function stops watching.
      The main process streams frames only for a session someone watches. */
  watch(sessionId: string, cb: (frame: BrowserFrame) => void): () => void;
  /** The owner's Stop: ends what runs, closes the session's browser and any app instance it
      launched (recordings are kept), and refuses the agent's calls until `allow`. */
  stop(sessionId: string): Promise<void>;
  /** The owner lets the agent use the browser again after a Stop. */
  allow(sessionId: string): Promise<void>;
}

export const BROWSER_CHANNELS = {
  views: 'canvas:browser:views',
  frame: 'canvas:browser:frame',
  watch: 'canvas:browser:watch',
  unwatch: 'canvas:browser:unwatch',
  stop: 'canvas:browser:stop',
  allow: 'canvas:browser:allow',
} as const;

/** Whether a session's browser is something to show: anything but a plain closed one. */
export const browserShown = (v: BrowserView | undefined | null): v is BrowserView => !!v && v.phase !== 'closed';
/** Whether the agent is using it right now (the "an agent is driving this" state). */
export const browserDriving = (v: BrowserView | undefined | null): boolean =>
  !!v && (v.phase === 'driving' || v.phase === 'starting' || v.phase === 'downloading' || v.phase === 'asking');

/** The live view's status line. */
export function browserStatus(v: BrowserView, who: string): string {
  switch (v.phase) {
    case 'downloading': return 'Downloading the browser';
    case 'starting': return v.target === 'app' ? 'Starting a separate Agent canvas' : 'Starting the browser';
    case 'driving': return `${who} is driving this ${v.target === 'app' ? 'app' : 'browser'}`;
    case 'asking': return 'Waiting for your approval';
    case 'idle': return `${who}'s ${v.target === 'app' ? 'app instance' : 'browser'} is idle`;
    case 'stopped': return 'You stopped the browser';
    case 'closed': return 'Browser closed';
  }
}
