// get_design_context's code: a layer of a design board as React + Tailwind, the reference a design
// tool's MCP server gives (Figma's does the same). It is a starting point the agent translates into
// the project's own stack and components; layers linked to code (Code Connect) come out as those
// components. Deterministic and local: same board, same code.
import { absolute, childrenOf, isFrame, kindOf, sizeOf } from '../../shared/designBoard.ts';
import { modeOf, resolvePaint, variablesUsed } from '../../shared/designLayers.ts';
import type { BoxSpec, CodeLink, MindBoard, MindNode, StyleTokens, TextStyle, UiSpec } from '../../shared/mindBoards.ts';

export interface DesignContext {
  code: string;
  /** Images the code names, by the constant it gives them, with their files on disk. */
  assets: Record<string, string>;
  /** Variables the layer uses, as CSS custom properties with their values in its mode. */
  variables: Record<string, string>;
  /** Code components it used, from Code Connect. */
  components: { node: string; name: string; source: string }[];
  layers: number;
  truncated: boolean;
}

const MAX_LAYERS = 600;
const FONT: Record<NonNullable<TextStyle['family']>, string> = { sans: 'font-sans', serif: 'font-serif', mono: 'font-mono', rounded: "font-['ui-rounded',sans-serif]" };
const SHADOW = { none: 'shadow-none', soft: 'shadow-md', strong: 'shadow-xl' } as const;
const PAD = { compact: 0.75, regular: 1, roomy: 1.3 } as const;

/** A variable's CSS custom property name. */
export const cssVar = (name: string) => '--' + name.replace(/[/.]/g, '-');
const px = (n: number) => `${Math.round(n * 100) / 100}px`;
const esc = (s: string) => s.replace(/[{}<>]/g, c => `{'${c}'}`);
const attr = (s: string) => JSON.stringify(s);
const pascal = (s: string) => (s.replace(/[^A-Za-z0-9]+(.)?/g, (_, c: string | undefined) => c ? c.toUpperCase() : '').replace(/^./, c => c.toUpperCase()).replace(/^(\d)/, '_$1') || 'Design').slice(0, 60);

export function designContext(board: MindBoard, nodeId: string | undefined, files: Record<string, string>): DesignContext {
  const byId = new Map(board.nodes.map(n => [n.id, n]));
  const target = nodeId ? byId.get(nodeId) : undefined;
  if (nodeId && !target) throw new Error(`No layer has the id ${nodeId} on ${board.id}.`);
  const assets: Record<string, string> = {};
  const vars: Record<string, string> = {};
  const components = new Map<string, { node: string; name: string; source: string; label?: string }>();
  let layers = 0, truncated = false;

  /** A paint as a Tailwind arbitrary value: the variable with its value as fallback, or the colour. */
  const paint = (p: string | undefined, n: MindNode) => {
    if (!p) return undefined;
    const mode = modeOf(n, byId, board.variables);
    const value = resolvePaint(p, board.variables, mode);
    if (!p.startsWith('{')) return p;
    const name = p.slice(1, -1);
    if (value) vars[cssVar(name)] = value;
    return `var(${cssVar(name)}${value ? ',' + value : ''})`;
  };
  /** The style tokens around a layer: its own over its frames'. */
  const tokens = (n: MindNode): Partial<StyleTokens> => {
    const chain: MindNode[] = [];
    for (let p: MindNode | undefined = n; p && chain.length < 12; p = p.parent ? byId.get(p.parent) : undefined) chain.unshift(p);
    return Object.assign({}, ...chain.map(c => c.style ?? {}));
  };
  const assetName = (n: MindNode) => {
    const name = 'img' + pascal(n.text || n.id);
    let unique = name, i = 2;
    while (assets[unique] && assets[unique] !== files[n.asset!]) unique = name + i++;
    assets[unique] = files[n.asset!] ?? n.asset!;
    return unique;
  };

  const boxClasses = (b: BoxSpec | undefined, n: MindNode): string[] => {
    if (!b) return [];
    const c: string[] = [];
    const fill = paint(b.fill, n), stroke = paint(b.stroke, n);
    if (fill) c.push(`bg-[${fill}]`);
    if (stroke) c.push(`border-[${px(b.strokeWidth ?? 1)}]`, `border-[${stroke}]`, 'border-solid');
    if (b.radius !== undefined) c.push(`rounded-[${px(b.radius)}]`);
    if (b.opacity !== undefined && b.opacity < 1) c.push(`opacity-[${b.opacity}]`);
    if (b.shadow && b.shadow !== 'none') c.push(SHADOW[b.shadow]);
    if (b.clip) c.push('overflow-hidden');
    return c;
  };
  const textClasses = (f: TextStyle | undefined, n: MindNode): string[] => {
    const t = f ?? {}, c: string[] = [];
    c.push(`text-[${px(t.size ?? 16)}]`);
    if (t.weight) c.push(`font-[${t.weight}]`);
    if (t.lineHeight) c.push(`leading-[${t.lineHeight}]`);
    if (t.letterSpacing) c.push(`tracking-[${px(t.letterSpacing)}]`);
    if (t.align && t.align !== 'left') c.push(`text-${t.align}`);
    const color = paint(t.color, n) ?? tokens(n).text;
    if (color) c.push(`text-[${color}]`);
    if (t.family) c.push(FONT[t.family]);
    if (t.italic) c.push('italic');
    if (t.decoration === 'underline') c.push('underline');
    if (t.decoration === 'strike') c.push('line-through');
    c.push((n.sizing?.w ?? 'hug') === 'hug' ? 'whitespace-pre' : 'whitespace-pre-wrap');
    return c;
  };
  /** Where and how big a layer is, in its parent: placed absolutely, or a flex item. */
  const placement = (n: MindNode, inFlex: MindNode | undefined, root: boolean): string[] => {
    const s = sizeOf(n), c: string[] = [];
    const sizing = (axis: 'w' | 'h') => n.sizing?.[axis] ?? (n.layout || n.kind === 'text' ? 'hug' : 'fixed');
    const dim = (axis: 'w' | 'h') => {
      const mode = sizing(axis);
      const main = inFlex?.layout?.mode === 'row' ? 'w' : 'h';
      if (mode === 'fill' && inFlex) return axis === main ? ['flex-1', 'min-w-0'] : ['self-stretch'];
      if (mode === 'hug') return [];
      return [`${axis}-[${px(s[axis])}]`];
    };
    if (!root && !inFlex) c.push('absolute', `left-[${px(n.x)}]`, `top-[${px(n.y)}]`);
    if (inFlex) c.push('shrink-0');
    // Text that hugs its words keeps them, as the board lays it out, in a stretching parent.
    if (inFlex?.layout?.align === 'stretch' && n.kind === 'text' && sizing(inFlex.layout.mode === 'row' ? 'h' : 'w') === 'hug') c.push('self-start');
    c.push(...dim('w'), ...dim('h'));
    return c;
  };
  const cls = (list: string[]) => list.filter(Boolean).length ? ` className=${attr([...new Set(list.filter(Boolean))].join(' '))}` : '';

  const component = (link: CodeLink, n: MindNode, pad: string) => {
    components.set(link.name, { node: n.id, name: link.name, source: link.source, ...(link.label && { label: link.label }) });
    if (link.snippet) return link.snippet.split('\n').map(l => pad + l).join('\n');
    const label = n.ui?.label ?? (n.instanceOf ? undefined : n.text);
    return label && !isFrame(n) ? `${pad}<${link.name}>${esc(label)}</${link.name}>` : `${pad}<${link.name} />`;
  };

  function ui(u: UiSpec, n: MindNode, place: string[], pad: string): string {
    const t = tokens(n);
    const scale = PAD[t.density ?? 'regular'];
    const radius = t.radius !== undefined ? `rounded-[${px(t.radius)}]` : 'rounded-md';
    const font = t.font ? FONT[t.font] : '';
    const text = t.text ? `text-[${t.text}]` : '';
    const muted = t.muted ? `text-[${t.muted}]` : 'opacity-70';
    const surface = t.surface ? `bg-[${t.surface}]` : '';
    const border = t.border ? `border border-[${t.border}]` : 'border';
    const accent = t.accent ?? '#3b82f6', on = t.onAccent ?? '#ffffff';
    const label = esc(u.label ?? '');
    const disabled = u.state === 'disabled' ? ' disabled' : '';
    const items = u.items ?? [];
    const ref = u.ref ? `${pad}{/* from ${u.ref.replace(/\*\//g, '* /')} */}\n` : '';
    const padX = px(16 * scale), padY = px(8 * scale);
    const tone = u.tone ?? 'primary';
    const btn = tone === 'primary' ? [`bg-[${accent}]`, `text-[${on}]`] : tone === 'danger' ? ['bg-[#d92d20]', 'text-white'] : tone === 'ghost' ? ['bg-transparent', text] : [surface, text, border];
    switch (u.type) {
      case 'button': return `${ref}${pad}<button type="button"${cls([...place, ...btn, radius, font, `px-[${padX}]`, `py-[${padY}]`, 'font-medium'])}${disabled}>${label || 'Button'}</button>`;
      case 'input': return `${ref}${pad}<label${cls([...place, 'flex', 'flex-col', 'gap-1', font, text])}>\n${pad}  ${label ? `<span${cls(['text-sm', muted])}>${label}</span>\n${pad}  ` : ''}<input${cls([surface, border, radius, `px-[${px(12 * scale)}]`, `py-[${padY}]`])} placeholder=${attr(u.detail ?? '')}${disabled} />\n${pad}</label>`;
      case 'toggle': case 'checkbox': {
        const on2 = (u.value ?? 0) > 0 || u.state === 'selected';
        return u.type === 'toggle'
          ? `${ref}${pad}<button type="button" role="switch" aria-checked={${on2}}${cls([...place, 'flex', 'items-center', 'gap-2', font, text])}${disabled}>\n${pad}  <span${cls(['relative', 'h-5', 'w-9', 'rounded-full', on2 ? `bg-[${accent}]` : (t.border ? `bg-[${t.border}]` : 'bg-gray-300')])}><span${cls(['absolute', 'top-0.5', on2 ? 'left-4' : 'left-0.5', 'h-4', 'w-4', 'rounded-full', 'bg-white'])} /></span>\n${pad}  ${label}\n${pad}</button>`
          : `${ref}${pad}<label${cls([...place, 'flex', 'items-center', 'gap-2', font, text])}>\n${pad}  <input type="checkbox" defaultChecked={${on2}}${cls([`accent-[${accent}]`])}${disabled} />\n${pad}  ${label}\n${pad}</label>`;
      }
      case 'chip': case 'badge': return `${ref}${pad}<span${cls([...place, 'inline-flex', 'items-center', u.type === 'chip' ? `px-[${padX}]` : 'px-2', 'py-0.5', 'rounded-full', 'text-sm', ((u.value ?? 0) > 0 || u.state === 'selected') || u.type === 'badge' ? `bg-[${accent}] text-[${on}]` : `${surface} ${border} ${text}`, font])}>${label || (u.type === 'chip' ? 'Chip' : 'Badge')}</span>`;
      case 'card': return `${ref}${pad}<article${cls([...place, 'flex', 'flex-col', 'gap-2', surface, border, radius, `p-[${px(16 * scale)}]`, font, text, t.shadow && t.shadow !== 'none' ? SHADOW[t.shadow] : ''])}>\n${pad}  <h3 className="font-semibold">${label}</h3>${u.detail ? `\n${pad}  <p${cls(['text-sm', muted])}>${esc(u.detail)}</p>` : ''}${items.length ? `\n${pad}  <div${cls(['flex', 'gap-2', 'text-xs', muted])}>${items.map(i => `<span>${esc(i)}</span>`).join('')}</div>` : ''}\n${pad}</article>`;
      case 'list': return `${ref}${pad}<ul${cls([...place, 'flex', 'flex-col', surface, border, radius, font, text])}>\n${(items.length ? items : [u.label ?? 'Item']).map((i, k) => `${pad}  <li${cls([`px-[${px(12 * scale)}]`, `py-[${padY}]`, u.value !== undefined && k === Math.round(u.value) ? `bg-[${accent}] text-[${on}]` : ''])}>${esc(i)}</li>`).join('\n')}\n${pad}</ul>`;
      case 'tabs': return `${ref}${pad}<div role="tablist"${cls([...place, 'flex', 'gap-1', font, text])}>\n${(items.length ? items : [u.label ?? 'Tab']).map((i, k) => `${pad}  <button type="button" role="tab" aria-selected={${k === Math.round(u.value ?? 0)}}${cls([`px-[${padX}]`, `py-[${padY}]`, radius, k === Math.round(u.value ?? 0) ? `bg-[${accent}] text-[${on}]` : ''])}>${esc(i)}</button>`).join('\n')}\n${pad}</div>`;
      case 'heading': return `${ref}${pad}<header${cls([...place, font, text])}>\n${pad}  <h2${cls(['text-2xl', 'font-semibold'])}>${label}</h2>${u.detail ? `\n${pad}  <p${cls([muted])}>${esc(u.detail)}</p>` : ''}\n${pad}</header>`;
      case 'text': return `${ref}${pad}<p${cls([...place, font, text])}>${esc(u.detail ?? u.label ?? '')}</p>`;
      case 'progress': return `${ref}${pad}<div${cls([...place, 'flex', 'flex-col', 'gap-1', font, text])}>${label ? `\n${pad}  <span${cls(['text-sm', muted])}>${label}</span>` : ''}\n${pad}  <div${cls(['h-2', 'rounded-full', t.border ? `bg-[${t.border}]` : 'bg-gray-200'])}><div${cls(['h-full', 'rounded-full', `bg-[${accent}]`, `w-[${u.value ?? 0}%]`])} /></div>\n${pad}</div>`;
      case 'avatar': return `${ref}${pad}<span${cls([...place, 'inline-grid', 'place-items-center', 'rounded-full', `bg-[${accent}]`, `text-[${on}]`, 'font-semibold', font])}>${esc((u.label ?? '?').split(/\s+/).slice(0, 2).map(w => [...w][0] ?? '').join('').toUpperCase())}</span>`;
      case 'toolbar': return `${ref}${pad}<div${cls([...place, 'flex', 'items-center', 'gap-2', surface, border, radius, `px-[${px(12 * scale)}]`, font, text])}>\n${pad}  <strong className="mr-auto">${label}</strong>\n${items.map(i => `${pad}  <button type="button"${cls([`px-[${px(10 * scale)}]`, 'py-1', radius])}>${esc(i)}</button>`).join('\n')}\n${pad}</div>`;
    }
  }

  function layer(n: MindNode, inFlex: MindNode | undefined, root: boolean, depth: number): string {
    const pad = '  '.repeat(depth + 2);
    if (n.hidden) return '';
    if (++layers > MAX_LAYERS) { truncated = true; return ''; }
    const place = placement(n, inFlex, root);
    const link = n.code ?? (n.instanceOf ? byId.get(n.instanceOf)?.code : undefined);
    if (link) return component(link, n, pad);
    if (isFrame(n)) {
      const t = n.style;
      const c = [...place];
      if (n.layout) {
        const l = n.layout;
        c.push('flex', l.mode === 'row' ? 'flex-row' : 'flex-col');
        if (l.gap) c.push(`gap-[${px(l.gap)}]`);
        const p = typeof l.padding === 'number' ? [l.padding, l.padding, l.padding, l.padding] : l.padding;
        if (p) c.push(p.every(v => v === p[0]) ? `p-[${px(p[0]!)}]` : `pt-[${px(p[0]!)}] pr-[${px(p[1]!)}] pb-[${px(p[2]!)}] pl-[${px(p[3]!)}]`);
        if (l.align) c.push({ start: 'items-start', center: 'items-center', end: 'items-end', stretch: 'items-stretch' }[l.align]);
        if (l.justify) c.push({ start: 'justify-start', center: 'justify-center', end: 'justify-end', between: 'justify-between' }[l.justify]);
        if (l.wrap) c.push('flex-wrap');
      } else c.push('relative');
      if (t?.canvas && !n.box?.fill) c.push(`bg-[${t.canvas}]`);
      if (t?.font) c.push(FONT[t.font]);
      if (t?.text) c.push(`text-[${t.text}]`);
      c.push(...boxClasses(n.box, n));
      const kids = childrenOf(board, n.id).map(k => layer(k, n.layout ? n : undefined, false, depth + 1)).filter(Boolean);
      const name = n.text ? ` data-name=${attr(n.text.split('\n')[0]!.slice(0, 80))}` : '';
      return kids.length ? `${pad}<div${name}${cls(c)}>\n${kids.join('\n')}\n${pad}</div>` : `${pad}<div${name}${cls(c)} />`;
    }
    if (n.ui) return ui(n.ui, n, place, pad);
    if (n.kind === 'text') return `${pad}<p${cls([...place, ...textClasses(n.font, n)])}>${esc(n.text)}</p>`;
    if (n.kind === 'shape' && n.shape) {
      const s = n.shape, size = sizeOf(n);
      if (s.type === 'vector' || s.type === 'line') {
        const vb = s.viewBox ?? [0, 0, size.w, size.h];
        const paths = s.type === 'line' ? [`<line x1="0" y1=${attr(String(size.h / 2))} x2=${attr(String(size.w))} y2=${attr(String(size.h / 2))} stroke=${attr(paint(s.stroke ?? s.fill, n) ?? 'currentColor')} strokeWidth=${attr(String(s.strokeWidth ?? 1))} />`]
          : (s.paths ?? []).map(p => `<path d=${attr(p.d)} fill=${attr(p.fill === null ? 'none' : paint(p.fill ?? s.fill, n) ?? 'currentColor')}${p.stroke ? ` stroke=${attr(paint(p.stroke, n)!)} strokeWidth=${attr(String(p.strokeWidth ?? 1))}` : ''}${p.rule ? ` fillRule=${attr(p.rule)}` : ''} />`);
        return `${pad}<svg viewBox=${attr(vb.join(' '))}${cls([...place, s.opacity !== undefined && s.opacity < 1 ? `opacity-[${s.opacity}]` : ''])} aria-hidden="true">\n${paths.map(p => pad + '  ' + p).join('\n')}\n${pad}</svg>`;
      }
      return `${pad}<div${cls([...place, ...boxClasses(s, n), s.type === 'ellipse' ? 'rounded-full' : ''])} />`;
    }
    if (n.asset) {
      const video = /\.(mp4|m4v|mov|ogv|webm)$/.test(n.asset);
      const name = assetName(n);
      if (video) return `${pad}<video src={${name}} controls${cls([...place, 'object-cover'])} />`;
      if (n.crop) {
        const c = n.crop;
        return `${pad}<div${cls([...place, 'relative', 'overflow-hidden'])}>\n${pad}  <img src={${name}} alt=${attr(n.text)}${cls(['absolute', 'max-w-none', `w-[${Math.round(10000 / c.w) / 100}%]`, `h-[${Math.round(10000 / c.h) / 100}%]`, `left-[${-Math.round(10000 * c.x / c.w) / 100}%]`, `top-[${-Math.round(10000 * c.y / c.h) / 100}%]`])} />\n${pad}</div>`;
      }
      return `${pad}<img src={${name}} alt=${attr(n.text)}${cls([...place, 'object-cover'])} />`;
    }
    return `${pad}<p${cls([...place, 'text-[16px]'])}>${esc(n.text)}</p>`;
  }

  const roots = target ? [target] : board.nodes.filter(n => !n.parent && (isFrame(n) || n.kind));
  const body = roots.length === 1 ? layer(roots[0]!, undefined, true, 0)
    : `    <div className="relative">\n${roots.map(r => layer({ ...r, ...absolute(r, byId) }, undefined, false, 1)).filter(Boolean).join('\n')}\n    </div>`;
  const name = pascal(target?.component?.name ?? target?.text ?? board.name);
  const imports = [...components.values()].map(c => `import { ${c.name.split('.')[0]} } from ${attr(c.source)};`);
  const consts = Object.entries(assets).map(([k, v]) => `const ${k} = ${attr(v)};`);
  const code = [
    `// ${target ? `${kindOf(target)} “${(target.text || target.id).split('\n')[0]}”` : 'Every frame'} on the design board “${board.name}”, as React + Tailwind.`,
    '// A reference: write it in the project\'s own stack, components and tokens.',
    ...imports, ...(imports.length ? [''] : []),
    ...consts, ...(consts.length ? [''] : []),
    `export default function ${name}() {`,
    '  return (',
    body || '    null',
    '  );',
    '}',
  ].join('\n');
  for (const v of variablesUsed(target ? [target] : board.nodes)) if (!vars[cssVar(v)]) {
    const value = resolvePaint(`{${v}}`, board.variables, target ? modeOf(target, byId, board.variables) : undefined);
    if (value) vars[cssVar(v)] = value;
  }
  return { code, assets, variables: vars, components: [...components.values()].map(({ node, name, source }) => ({ node, name, source })), layers, truncated };
}

/** The board's layers as a small XML tree, as a design tool's get_metadata gives it: ids, kinds,
    names, positions in their parent and sizes. */
export function metadataXml(board: MindBoard, nodeId?: string): string {
  const byId = new Map(board.nodes.map(n => [n.id, n]));
  const x = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
  const tag = (n: MindNode, depth: number): string => {
    const pad = '  '.repeat(depth);
    const s = sizeOf(n);
    const kind = kindOf(n);
    const attrs = [`id="${x(n.id)}"`, `name="${x((n.text || n.ui?.label || '').split('\n')[0]!.slice(0, 100))}"`, `x="${n.x}"`, `y="${n.y}"`, `width="${s.w}"`, `height="${s.h}"`];
    if (n.layout) attrs.push(`layout="${n.layout.mode}"`);
    if (n.instanceOf) attrs.push(`instance-of="${x(n.instanceOf)}"`);
    if (n.from) attrs.push(`from="${x(n.from)}"`);
    if (n.code) attrs.push(`code="${x(n.code.name)}"`);
    if (n.ui?.ref) attrs.push(`ref="${x(n.ui.ref)}"`);
    if (n.hidden) attrs.push('hidden="true"');
    const kids = isFrame(n) ? childrenOf(board, n.id) : [];
    return kids.length ? `${pad}<${kind} ${attrs.join(' ')}>\n${kids.map(k => tag(k, depth + 1)).join('\n')}\n${pad}</${kind}>` : `${pad}<${kind} ${attrs.join(' ')} />`;
  };
  if (nodeId) {
    const n = byId.get(nodeId);
    if (!n) throw new Error(`No layer has the id ${nodeId} on ${board.id}.`);
    return tag(n, 0);
  }
  const top = board.nodes.filter(n => !n.parent || !byId.has(n.parent));
  return `<board id="${x(board.id)}" name="${x(board.name)}" version="${board.version}">\n${top.map(n => tag(n, 1)).join('\n')}\n</board>`;
}

/** The variables and styles a layer uses (or the whole board's), with values per mode. */
export function variableDefs(board: MindBoard, nodeId?: string) {
  const byId = new Map(board.nodes.map(n => [n.id, n]));
  const target = nodeId ? byId.get(nodeId) : undefined;
  if (nodeId && !target) throw new Error(`No layer has the id ${nodeId} on ${board.id}.`);
  const scope = target ? [target, ...board.nodes.filter(n => { for (let p = n.parent ? byId.get(n.parent) : undefined, i = 0; p && i < 12; p = p.parent ? byId.get(p.parent) : undefined, i++) if (p.id === target.id) return true; return false; })] : board.nodes;
  const used = target ? variablesUsed(scope) : new Set(Object.keys(board.variables?.vars ?? {}));
  const mode = target ? modeOf(target, byId, board.variables) : undefined;
  const variables: Record<string, { css: string; type: string; value?: string | number; values: Record<string, string | number>; description?: string }> = {};
  for (const name of used) {
    const v = board.variables?.vars[name];
    if (!v) continue;
    variables[name] = { css: cssVar(name), type: v.type, ...(mode !== undefined && v.values[mode] !== undefined && { value: v.values[mode] }), values: v.values, ...(v.description && { description: v.description }) };
  }
  const styles: Record<string, Partial<StyleTokens>> = {};
  for (const n of scope) if (n.style && Object.keys(n.style).length) styles[n.id] = n.style;
  const text: Record<string, TextStyle> = {};
  for (const n of scope) if (n.font) text[n.id] = n.font;
  return { modes: board.variables?.modes ?? [], ...(mode && { mode }), variables, styles, textStyles: text };
}
