// What on the canvas a call can point at, by name: every session card, zone, note, image and
// board preview, and how each one is found on the page (to light it) and travelled to.
import type { Layout, SessionView, Snapshot } from '../../../shared/types.ts';
import { targetKey, type Target } from './director.ts';

export interface PreviewPin { session: string; zone: string; title: string }

const shortName = (s: SessionView) => s.name || '(untitled)';

/** Everything the voice may speak of, sessions first. Hidden zones and their sessions are left
    out, as the canvas does not show them. */
export function canvasTargets(snapshot: Pick<Snapshot, 'sessions'> | null, layout: Layout | null, previews: readonly PreviewPin[] = []): Target[] {
  if (!snapshot || !layout) return [];
  const hidden = new Set(layout.zones.filter((z) => z.hiddenAt !== undefined).map((z) => z.id));
  const zoneOf = (s: SessionView) => layout.assignments[s.id] ?? `folder:${s.folder}`;
  const out: Target[] = [];
  for (const s of snapshot.sessions) {
    if (hidden.has(zoneOf(s)) && s.state !== 'working' && s.state !== 'needs_you') continue;
    out.push({ key: targetKey('session', s.id), kind: 'session', id: s.id, name: shortName(s) });
  }
  for (const z of layout.zones) {
    if (hidden.has(z.id) || !z.name) continue;
    out.push({ key: targetKey('zone', z.id), kind: 'zone', id: z.id, name: z.name });
  }
  for (const n of layout.notes ?? []) if (n.title.trim()) out.push({ key: targetKey('note', n.id), kind: 'note', id: n.id, name: n.title.trim() });
  for (const it of layout.items ?? []) {
    const name = it.caption?.trim() || it.name.replace(/\.[a-z0-9]+$/i, '');
    if (name) out.push({ key: targetKey('image', it.id), kind: 'image', id: it.id, name });
  }
  for (const p of previews) if (p.title.trim()) out.push({ key: targetKey('preview', p.session), kind: 'preview', id: p.session, name: `${p.title.trim()} preview`, aliases: [p.title.trim()] });
  return out;
}

/** The element a lit target is drawn on, as a CSS selector (it survives a re-render: the light
    is a style rule, not a class React could take away). */
export function litSelector(t: Target, previews: readonly PreviewPin[] = []): string | null {
  const id = CSS.escape(t.id);
  switch (t.kind) {
    case 'session': return `.board [data-card-id="${id}"]`;
    case 'zone': return `.board .zone[data-zone-id="${id}"]`;
    case 'note': case 'image': return `.board [data-item-id="${id}"]`;
    case 'preview': return previews.some((p) => p.session === t.id) ? `.board [data-preview-session="${id}"]` : null;
    case 'card': return `.voice-stage [data-stage-card="${id}"]`;
  }
}

/** Finds a target by its id or name, as point_at is given it. */
export function resolveTarget(targets: readonly Target[], kind: string | undefined, id: string | undefined, name: string | undefined): Target | null {
  const pool = kind ? targets.filter((t) => t.kind === kind) : targets;
  if (id) {
    const exact = pool.find((t) => t.id === id) ?? pool.find((t) => t.key === id);
    if (exact) return exact;
  }
  const wanted = (name ?? id ?? '').trim().toLowerCase();
  if (!wanted) return null;
  return pool.find((t) => t.name.toLowerCase() === wanted)
    ?? pool.find((t) => t.name.toLowerCase().includes(wanted))
    ?? pool.find((t) => wanted.includes(t.name.toLowerCase()) && t.name.length >= 4)
    ?? null;
}
