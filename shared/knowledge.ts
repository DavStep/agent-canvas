// A project's knowledge base (docs/knowledge.md): lessons agents and the owner keep, one markdown
// entry each, injected into later briefs as background notes. These are the shapes the page and
// the main process share; the store itself is server/knowledge.

/** Who wrote an entry. An agent-written entry is marked so in every brief it goes into, because
    an agent may have taken it from untrusted content (a web page, a pasted log). */
export type KnowledgeAuthor = 'agent' | 'owner';

/** One entry as it is stored: front matter plus a markdown body. */
export interface KnowledgeEntry {
  /** The file name without `.md`: lowercase words joined by hyphens. */
  id: string;
  title: string;
  tags: string[];
  body: string;
  author: KnowledgeAuthor;
  /** Where it came from: `session:<card id>` (the chat that wrote it), `brief:<id>` (a worker
      writing from the brief it was given), `seed`, or null (the owner). */
  source: string | null;
  /** YYYY-MM-DD, when it was written and last changed. */
  created: string;
  updated: string;
  pinned: boolean;
}

/** An entry as Settings → Knowledge shows it. */
export interface KnowledgeEntryView extends KnowledgeEntry {
  /** Written by an agent and not opened by the owner since it last changed. */
  unseen: boolean;
  /** The chat its source names, when known: Settings opens it. */
  session: string | null;
  /** How many briefs it went into, and the last time. */
  used: number;
  lastUsed: number | null;
}

/** A file in the store that is never injected: it failed the scan, or could not be read. */
export interface KnowledgeRefusal { file: string; reason: string; at: number }

/** One brief that had knowledge injected: which entries, into which session. */
export interface KnowledgeBriefRecord {
  id: string;
  at: number;
  role: 'orchestrator' | 'worker';
  /** The chat that got the brief, once known. */
  session: string | null;
  /** The brief's first line, to tell briefs apart. */
  task: string;
  entries: { id: string; title: string; pinned: boolean; author: KnowledgeAuthor }[];
}

/** Where a project's entries live: in its repository (travels with it, reviewed in git) or, for a
    folder that is not a repository, in the app's data folder. */
export interface KnowledgeStoreInfo { folder: string; kind: 'repo' | 'app'; dir: string }

export interface KnowledgeProjectView extends KnowledgeStoreInfo {
  entries: KnowledgeEntryView[];
  refused: KnowledgeRefusal[];
  briefs: KnowledgeBriefRecord[];
}

/** What the owner can change from Settings. */
export interface KnowledgeDraft { title: string; tags: string[]; body: string; pinned?: boolean }

export type KnowledgeRequest =
  | { op: 'projects' }
  | { op: 'list'; folder: string }
  | { op: 'save'; folder: string; id: string | null; draft: KnowledgeDraft }
  | { op: 'pin'; folder: string; id: string; pinned: boolean }
  | { op: 'delete'; folder: string; id: string }
  | { op: 'seen'; folder: string; id: string }
  | { op: 'preview'; folder: string; task: string }
  | { op: 'export'; folder: string }
  | { op: 'import'; folder: string };

export type KnowledgeReply =
  | { op: 'projects'; projects: { folder: string; name: string; entries: number; unseen: number }[] }
  | { op: 'list'; project: KnowledgeProjectView }
  | { op: 'saved'; id: string; project: KnowledgeProjectView }
  | { op: 'preview'; entries: { id: string; title: string; pinned: boolean; author: KnowledgeAuthor; score: number }[]; block: string }
  | { op: 'exported'; file: string | null; count: number }
  | { op: 'imported'; added: number; refused: { title: string; reason: string }[]; project: KnowledgeProjectView };

export const MAX_TITLE = 120;
export const MAX_TAGS = 8;
export const MAX_TAG = 32;
export const MAX_BODY = 4000;
