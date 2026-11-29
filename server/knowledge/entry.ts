// One knowledge entry as a markdown file: YAML-style front matter (a small, fixed set of keys, so
// no YAML library) and a markdown body. The file name is the entry's id.
//
//   ---
//   title: "Install only from main"
//   tags: [install, release]
//   author: owner
//   source: session:3f2a…      (or brief:<id> from a worker's brief, or none)
//   created: 2026-11-29
//   updated: 2026-11-29
//   pinned: true
//   ---
//
//   Build and install only from main …
import { MAX_BODY, MAX_TAG, MAX_TAGS, MAX_TITLE, type KnowledgeAuthor, type KnowledgeEntry } from '../../shared/knowledge.ts';

export const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Lowercase words joined by hyphens, at most 60 characters: a title's file name. */
export function slug(title: string): string {
  const s = title.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
  return s === '' ? 'entry' : s;
}

/** A tag as entries keep it: lowercase, hyphenated, short. */
export function cleanTag(tag: string): string {
  return tag.trim().toLowerCase().replace(/^#/, '').replace(/[^a-z0-9.+-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, MAX_TAG);
}
export const cleanTags = (tags: readonly string[]): string[] => [...new Set(tags.map(cleanTag).filter((t) => t !== ''))].slice(0, MAX_TAGS);

function value(raw: string): string {
  const v = raw.trim();
  if (v.startsWith('"')) { try { return String(JSON.parse(v)); } catch { return v.slice(1, -1); } }
  if (v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
  return v;
}

function list(raw: string): string[] {
  const v = raw.trim();
  if (v.startsWith('[')) {
    try { const parsed: unknown = JSON.parse(v); if (Array.isArray(parsed)) return parsed.map(String); } catch { /* the plain form */ }
    return v.slice(1, v.endsWith(']') ? -1 : undefined).split(',').map(value).filter((t) => t !== '');
  }
  return v === '' ? [] : v.split(',').map(value);
}

export class EntryError extends Error {}

/** Reads an entry file; throws an EntryError saying what is wrong with it. */
export function parseEntry(id: string, text: string): KnowledgeEntry {
  const m = /^﻿?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/.exec(text);
  if (!m) throw new EntryError('it has no front matter (a --- block with a title)');
  const fields = new Map<string, string>();
  for (const line of m[1]!.split(/\r?\n/)) {
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    const kv = /^([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.*)$/.exec(line);
    if (kv) fields.set(kv[1]!.toLowerCase(), kv[2]!);
  }
  const title = value(fields.get('title') ?? '').replace(/\s+/g, ' ').trim();
  if (title === '') throw new EntryError('its front matter has no title');
  const author: KnowledgeAuthor = value(fields.get('author') ?? '') === 'owner' ? 'owner' : 'agent';
  const source = value(fields.get('source') ?? '');
  const created = value(fields.get('created') ?? '');
  const updated = value(fields.get('updated') ?? '');
  const today = day(Date.now());
  return {
    id,
    title: title.slice(0, MAX_TITLE),
    tags: cleanTags(list(fields.get('tags') ?? '')),
    body: m[2]!.replace(/^\s*\n/, '').trimEnd().slice(0, MAX_BODY),
    // An entry that does not say who wrote it counts as an agent's: the cautious reading.
    author,
    source: source === '' || source === 'none' || source === 'owner' ? null : source,
    created: DAY.test(created) ? created : DAY.test(updated) ? updated : today,
    updated: DAY.test(updated) ? updated : DAY.test(created) ? created : today,
    pinned: /^(?:true|yes)$/i.test(value(fields.get('pinned') ?? '')),
  };
}

/** The file for an entry. Values are written so parseEntry reads them back exactly. */
export function formatEntry(e: KnowledgeEntry): string {
  return [
    '---',
    `title: ${JSON.stringify(e.title)}`,
    `tags: [${e.tags.join(', ')}]`,
    `author: ${e.author}`,
    `source: ${e.source ?? 'none'}`,
    `created: ${e.created}`,
    `updated: ${e.updated}`,
    `pinned: ${e.pinned}`,
    '---',
    '',
    e.body.trimEnd(),
    '',
  ].join('\n');
}
