// upload_assets with an SVG: its paths become a vector layer the board draws and an agent can edit.
// Only path data, fills and strokes are taken; everything else in the file (scripts, styles, links,
// images) is left out.
import fs from 'node:fs/promises';
import path from 'node:path';
import { vectorPath } from '../../shared/mindBoards.ts';
import { relativeSteps } from '../../shared/files.ts';

const attr = (tag: string, name: string) => new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(tag)?.slice(2).find(v => v !== undefined);
const colour = (v: string | undefined) => {
  if (v === undefined) return undefined;
  if (v === 'none') return null;
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v.trim());
  if (!hex) return undefined;
  const h = hex[1]!;
  return '#' + (h.length === 3 ? [...h].map(c => c + c).join('') : h).toLowerCase();
};

export async function svgLayer(root: string, file: string) {
  const base = await fs.realpath(root);
  const full = await fs.realpath(path.join(base, ...relativeSteps(file)));
  if (!full.startsWith(base + path.sep)) throw new Error('Name a file inside the project.');
  const stat = await fs.stat(full);
  if (stat.size > 2 * 1024 * 1024) throw new Error(`${file}: an SVG of at most 2 MB.`);
  const text = await fs.readFile(full, 'utf8');
  const svg = /<svg\b[^>]*>/i.exec(text)?.[0];
  if (!svg) throw new Error(`${file} is not an SVG.`);
  const box = attr(svg, 'viewBox')?.trim().split(/[\s,]+/).map(Number);
  const width = Number.parseFloat(attr(svg, 'width') ?? ''), height = Number.parseFloat(attr(svg, 'height') ?? '');
  const viewBox = box && box.length === 4 && box.every(Number.isFinite) && box[2]! > 0 && box[3]! > 0 ? box as [number, number, number, number]
    : width > 0 && height > 0 ? [0, 0, width, height] as [number, number, number, number] : [0, 0, 24, 24] as [number, number, number, number];
  const rootFill = colour(attr(svg, 'fill'));
  const paths = [];
  for (const m of text.matchAll(/<path\b[^>]*>/gi)) {
    const d = attr(m[0], 'd');
    if (!d) continue;
    const fill = colour(attr(m[0], 'fill')) ?? rootFill;
    const stroke = colour(attr(m[0], 'stroke'));
    const width = Number.parseFloat(attr(m[0], 'stroke-width') ?? '');
    const rule = attr(m[0], 'fill-rule');
    const p = vectorPath.safeParse({ d: d.trim(), ...(fill !== undefined && { fill }), ...(stroke && { stroke }), ...(width > 0 && width <= 100 && { strokeWidth: width }), ...((rule === 'evenodd' || rule === 'nonzero') && { rule }) });
    if (p.success) paths.push(p.data);
    if (paths.length >= 64) break;
  }
  if (!paths.length) throw new Error(`${file} has no paths to draw (shapes other than <path> are not read).`);
  const w = Math.max(8, Math.min(2000, Math.round(width > 0 ? width : viewBox[2])));
  return { kind: 'shape' as const, shape: { type: 'vector' as const, paths, viewBox }, w };
}
