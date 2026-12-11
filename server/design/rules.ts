// create_design_system_rules: what the project's design boards define, as the facts a rules file
// needs. The agent reads the codebase as well and writes the file; this gives the board's side.
import { kindOf } from '../../shared/designBoard.ts';
import type { BoardView } from '../../shared/mindBoards.ts';
import { cssVar } from './codegen.ts';

export function designRules(boards: BoardView[]): string {
  const out: string[] = ['# Design system rules: facts from the design boards', ''];
  if (!boards.length) out.push('This project has no design boards yet.', '');
  for (const b of boards) {
    const components = b.nodes.filter(n => n.component);
    const linked = b.nodes.filter(n => n.code && !n.component);
    const styled = b.nodes.filter(n => n.style?.name && !n.from);
    const fonts = b.nodes.filter(n => n.font && !n.from);
    if (!components.length && !linked.length && !styled.length && !b.variables && !fonts.length) continue;
    out.push(`## Board “${b.name}” (${b.id})`, '');
    if (components.length) {
      out.push('Components:');
      for (const c of components) out.push(`- ${c.component!.name ?? c.text} (${c.id})${c.component!.description ? `: ${c.component!.description}` : ''}${c.code ? ` → \`${c.code.name}\` from \`${c.code.source}\`` : ' → no code component linked yet'}; ${b.nodes.filter(n => n.instanceOf === c.id).length} instances`);
      out.push('');
    }
    if (linked.length) {
      out.push('Other layers linked to code:');
      for (const n of linked) out.push(`- ${kindOf(n)} ${n.id} → \`${n.code!.name}\` from \`${n.code!.source}\``);
      out.push('');
    }
    if (b.variables) {
      out.push(`Variables (modes: ${b.variables.modes.join(', ')}):`);
      for (const [name, v] of Object.entries(b.variables.vars)) out.push(`- \`${cssVar(name)}\` (${v.type}): ${b.variables.modes.map(m => `${m} ${v.values[m] ?? '–'}`).join(', ')}${v.description ? ` (${v.description})` : ''}`);
      out.push('');
    }
    if (styled.length) {
      out.push('Frame styles:');
      for (const n of styled) out.push(`- ${n.style!.name} on ${n.id}: ${Object.entries(n.style!).filter(([k]) => k !== 'name').map(([k, v]) => `${k} ${v}`).join(', ')}`);
      out.push('');
    }
    const seen = new Set<string>();
    const text = fonts.map(n => JSON.stringify(n.font)).filter(f => !seen.has(f) && seen.add(f));
    if (text.length) out.push('Text styles in use:', ...text.map(t => `- ${t}`), '');
  }
  out.push('## How to build from these boards', '',
    '- Start with get_design_context on the layer (or the owner\'s selection), then get_screenshot; on a large board, get_metadata first and fetch only the layers you need.',
    '- The code is React + Tailwind as a reference. Write it in this project\'s stack and conventions; replace raw colours and sizes with the project\'s tokens (the variables above map to CSS custom properties of the same name).',
    '- Reuse the code components linked above instead of new markup. Link new ones with add_code_connect_map.',
    '- Use the image files the context names; do not add placeholder images or new icon packages.',
    '- Compare the result with get_screenshot before calling it done.',
    '', 'Add to these rules what the codebase shows: where components live, the styling approach, naming, and the token files.');
  return out.join('\n');
}
