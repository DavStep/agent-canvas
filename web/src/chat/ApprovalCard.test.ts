import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ChatItem } from '../../../shared/chat.ts';
import { ApprovalCard, approvalKey } from './ApprovalCard.tsx';

type Approval = Extract<ChatItem, { kind: 'approval' }>;
const approval = (patch: Partial<Approval> = {}): Approval => ({
  kind: 'approval', id: 'p1', at: 0, toolItemId: null, title: 'Allow this command?', detail: 'npm test',
  alwaysLabel: null, status: 'pending', ...patch,
});

const keyOn = (key: string, patch: Partial<Parameters<typeof approvalKey>[0]> = {}) =>
  approvalKey({ key, onCard: true, within: true, pending: true, modifiers: false, ...patch });

describe('approval keyboard', () => {
  it('allows on Enter and denies on Esc on the focused pending card', () => {
    expect(keyOn('Enter')).toBe('allow');
    expect(keyOn('Escape')).toBe('deny');
  });

  it('does nothing when focus is not on the card', () => {
    expect(keyOn('Enter', { onCard: false, within: false })).toBeNull();
    expect(keyOn('Escape', { onCard: false, within: false })).toBeNull();
  });

  it('leaves Enter to a focused button inside the card, but Esc still denies', () => {
    expect(keyOn('Enter', { onCard: false })).toBeNull();
    expect(keyOn('Escape', { onCard: false })).toBe('deny');
  });

  it('does nothing once the approval is answered or expired', () => {
    expect(keyOn('Enter', { pending: false })).toBeNull();
    expect(keyOn('Escape', { pending: false })).toBeNull();
  });

  it('ignores Enter with a modifier', () => {
    expect(keyOn('Enter', { modifiers: true })).toBeNull();
  });
});

describe('ApprovalCard', () => {
  const render = (a: Approval) => renderToStaticMarkup(createElement(ApprovalCard, { item: a, tool: null, onAnswer: () => {} }));

  it('offers Always allow only with the engine\'s label, and names where it is saved', () => {
    expect(render(approval())).not.toContain('Always allow');
    const out = render(approval({ alwaysLabel: "this project's local settings" }));
    expect(out).toContain('Always allow');
    expect(out).toContain('this project&#x27;s local settings');
  });

  it('preserves a long multiline shell command alongside its reason', () => {
    const command = 'npm test -- ' + 'task-name '.repeat(24) + '\n&& npm run build';
    const tool = { kind: 'tool' as const, id: 'cmd', at: 0, tool: 'command' as const, name: 'Bash',
      target: command, status: 'waiting' as const, output: null, exitCode: null, diffs: [] };
    const out = renderToStaticMarkup(createElement(ApprovalCard, {
      item: approval({ detail: command + '\n\nCheck the build.' }), tool, onAnswer: () => {},
    }));
    expect(out).toContain('Show full command');
    expect(out).toContain('Copy full command');
    expect(out).toContain('aria-expanded="false"');
    expect(out).toContain('Check the build.');
    expect(out).not.toContain('class="i chev"');
  });

  it('a plan approval shows the whole plan as Markdown, not one cut line', () => {
    const plan = `# Fix the login bug\n\n1. Reproduce it\n2. ${'Write the failing test. '.repeat(30)}`;
    const tool = { kind: 'tool' as const, id: 'tu', at: 0, tool: 'other' as const, name: 'ExitPlanMode', target: 'Fix the login bug', status: 'waiting' as const, output: plan, exitCode: null, diffs: [] };
    const out = renderToStaticMarkup(createElement(ApprovalCard, { item: approval({ title: 'Approve this plan?', detail: plan }), tool, onAnswer: () => {} }));
    expect(out).toContain('<h3>Fix the login bug</h3>');
    // The header says what it is, not the tool's internal name; the plan carries its own title.
    expect(out).toContain('<span class="t-ask-tool"><span class="mlabel">Plan</span></span>');
    expect(out).toContain('<ol>');
    expect(out).toContain('Write the failing test. '.repeat(30).trim());
  });

  it('heads a waiting card with the amber circling ring, its label and a hatched rule, whatever the provider', () => {
    const out = render(approval());
    // The working plate's ring (eight lit dots round an unlit centre), in the needs-you amber.
    expect(out).toContain('class="mx is-working tone-needs"');
    expect(out.match(/class="on"/g)).toHaveLength(8);
    expect(out).toContain('<span class="mlabel t-ask-state">Waiting for you</span>');
    expect(out).toContain('<hr class="hatch" aria-hidden="true"/>');
    // No tool to name: the header still stands.
    expect(out).not.toContain('t-ask-tool');
  });

  it('names the tool at the far end of the header: a command by its name, an edit with its path and counts', () => {
    const base = { kind: 'tool' as const, id: 't', at: 0, status: 'waiting' as const, output: null, exitCode: null };
    const command = renderToStaticMarkup(createElement(ApprovalCard, {
      item: approval(), tool: { ...base, tool: 'command' as const, name: 'Bash', target: 'npm test', diffs: [] }, onAnswer: () => {},
    }));
    expect(command).toContain('<span class="t-ask-tool"><span class="mlabel">Bash</span></span>');
    const edit = renderToStaticMarkup(createElement(ApprovalCard, {
      item: approval({ title: 'Allow these edits?', detail: '' }), onAnswer: () => {},
      tool: { ...base, tool: 'edit' as const, name: 'Edit', target: 'src/a.ts', diffs: [{ path: 'src/a.ts', added: 2, removed: 1, unified: '' }] },
    }));
    expect(edit).toContain('<span class="target" title="src/a.ts">src/a.ts</span>');
    expect(edit).toContain('<span class="plus">+2</span><span class="minus">−1</span>');
  });

  it('keeps the buttons in their order and the "Always allow" scope directly before them', () => {
    const out = render(approval({ alwaysLabel: 'this session' }));
    const at = (text: string) => out.indexOf(text);
    expect(at('>Allow once</button>')).toBeGreaterThan(-1);
    expect(at('>Allow once</button>')).toBeLessThan(at('Always allow</button>'));
    expect(at('Always allow</button>')).toBeLessThan(at('>Deny</button>'));
    expect(at('remembers the permission for this session')).toBeGreaterThan(-1);
    expect(at('remembers the permission for this session')).toBeLessThan(at('class="t-ask-actions"'));
    expect(out).toContain('<kbd>↵</kbd><span>allow</span><kbd>esc</kbd><span>deny</span>');
  });

  it('typesets the exact Codex prefix as code, including embedded backticks and whitespace', () => {
    const scope = 'your Codex rules, permanently (not just this session): commands starting with ';
    const prefix = 'npm test  `echo suite`\n-- <fixture>';
    const out = render(approval({ alwaysLabel: scope + '`' + prefix + '`' }));
    expect(out).toContain('permanently allows commands starting with <code>npm test  `echo suite`\n-- &lt;fixture&gt;</code>');
    const id = out.match(/<dd id="([^"]+)"/)?.[1];
    expect(id).toBeTruthy();
    expect(out).toContain(`aria-describedby="${id}"`);
    expect(render(approval({ alwaysLabel: "this project's local settings" }))).not.toContain('<code>');
  });

  it('shows an expired approval as expired, with no buttons', () => {
    const out = render(approval({ status: 'expired' }));
    expect(out).toContain('Expired');
    expect(out).not.toContain('<button');
  });
});
