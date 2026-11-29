// The canvas agent's state, as the corner globe and the Dock show it: the planet stays white, and a
// soft radial glow behind it carries the state's colour; never an outline ring, never a tint of the
// planet. This was lost once already (a commit from a stale index put the old ring back), so the
// stylesheets and the Dock's colours are pinned here.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { oklch, TONE } from '../../../electron/planetIcon.ts';

const SRC = join(__dirname, '..');
const read = (file: string) => readFileSync(join(SRC, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const agentCss = read('agent/agent.css');
const themeCss = read('theme.css');

/** Every innermost rule in every stylesheet under web/src: its selector and its declarations. */
function rules(): { file: string; selector: string; body: string }[] {
  const out: { file: string; selector: string; body: string }[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.css')) {
        const css = readFileSync(p, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
        for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) out.push({ file: p.slice(SRC.length + 1), selector: m[1]!.trim(), body: m[2]! });
      }
    }
  };
  walk(SRC);
  return out;
}

const STATES = ['working', 'needs', 'look', 'done', 'interrupted'] as const;
/** Each state's glow colour, theme.css's token for it (the request: working the accent, needs you
    amber, to look at purple, done green, interrupted red; idle none). */
const TOKEN: Record<(typeof STATES)[number], string> = {
  working: '--orb-accent',
  needs: '--orb-warning',
  look: '--status-look',
  done: '--live',
  interrupted: '--interrupt-ink',
};

describe('the corner globe shows its state as a glow behind a white planet', () => {
  it('glows in each state’s colour, and not at all when idle', () => {
    for (const s of STATES) expect(agentCss).toMatch(new RegExp(`\\.agent-orb\\.is-${s}\\s*\\{\\s*--orb-tone:\\s*var\\(${TOKEN[s]}\\);\\s*\\}`));
    // The idle globe stays clear on hover. Active states keep their status glow.
    expect(agentCss).not.toMatch(/\.agent-btn:hover \.agent-orb\s*\{[^}]*--orb-glow/);
    expect(agentCss).toMatch(/\.agent-orb\s*\{[^}]*--orb-glow:\s*0;/);
    expect(agentCss).toMatch(/\.agent-orb:is\(\.is-working, \.is-needs, \.is-look, \.is-done, \.is-interrupted\)\s*\{\s*--orb-glow:\s*1;\s*\}/);
  });

  it('draws the glow as a soft radial gradient behind the globe, in the state’s colour', () => {
    const glow = /\.agent-orb::before\s*\{([^}]*)\}/.exec(agentCss)?.[1] ?? '';
    expect(glow).toMatch(/radial-gradient\(/);
    expect(glow).toMatch(/var\(--orb-tone\)/);
    expect(glow).toMatch(/transparent 100%/);
  });

  it('maps the state words to tokens that are really colours in theme.css', () => {
    for (const token of Object.values(TOKEN)) expect(themeCss).toMatch(new RegExp(`${token}:\\s*(oklch|var|color-mix)\\(`));
    expect(themeCss).toMatch(/--orb-accent:\s*var\(--highlight\)/);
  });

  it('never draws an outline ring for the state', () => {
    for (const r of rules()) {
      if (!/\.agent-(orb|btn)/.test(r.selector)) continue;
      // The old status ring was the orb's ::after, coloured by state and pulsing at work.
      expect(r.selector, `${r.file}: ${r.selector}`).not.toMatch(/\.agent-orb[^,]*::after/);
      // No border, outline or box-shadow on the orb or its button that follows the state's colour.
      if (/\.is-(working|needs|look|done|interrupted)\b/.test(r.selector) || /--orb-tone/.test(r.body)) {
        expect(r.body, `${r.file}: ${r.selector}`).not.toMatch(/(^|;|\s)(border(-color)?|outline(-color)?|box-shadow)\s*:\s*(?!\s*(none|transparent)\s*(;|$))/);
      }
    }
    expect(read('motion.css')).not.toMatch(/agent-ring|\.agent-orb[^{,]*::after/);
  });

  it('keeps the planet white in every state: nothing tints the globe or its dots', () => {
    expect(agentCss).toMatch(/\.agent-globe\s*\{[^}]*color:\s*var\(--orb-ink\)/);
    expect(themeCss).toMatch(/--orb-ink:\s*var\(--foreground\)/);
    for (const r of rules()) {
      if (!/\.is-(working|needs|look|done|interrupted)\b/.test(r.selector) || !/agent-(orb|globe|idle-globe)/.test(r.selector)) continue;
      // A state may set the glow's colour and strength, nothing that reaches the planet's ink.
      expect(r.body, `${r.file}: ${r.selector}`).not.toMatch(/(^|;|\s)(color|filter|--orb-ink|--orb-ring-ink|text-decoration-color)\s*:/);
    }
  });
});

describe('the Dock glows in the same colours as the corner globe', () => {
  /** A theme.css `oklch(l c h)` value, by token, following one var() hop. */
  const themeOklch = (token: string): [number, number, number] => {
    const value = new RegExp(`${token}:\\s*([^;]+);`).exec(themeCss)?.[1]?.trim() ?? '';
    const hop = /^var\((--[\w-]+)\)$/.exec(value);
    if (hop) return themeOklch(hop[1]!);
    const m = /^oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)$/.exec(value);
    if (!m) throw new Error(`${token} is not a plain oklch() colour: ${value}`);
    return [Number(m[1]), Number(m[2]), Number(m[3])];
  };

  it('uses theme.css’s colour for each state, and none at rest', () => {
    for (const s of STATES) expect(TONE[s].color, s).toEqual(oklch(...themeOklch(TOKEN[s])));
    expect(TONE.idle.color).toEqual([255, 255, 255]);
    expect(TONE.idle.glow).toBeLessThan(0.1);
    for (const s of STATES) expect(TONE[s].glow, s).toBeGreaterThan(0.25);
  });
});
