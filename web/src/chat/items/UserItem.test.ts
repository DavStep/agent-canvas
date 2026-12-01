import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { withFiles } from '../../../../shared/attachments.ts';
import { markBrief } from '../../../../shared/brief.ts';
import { UserItem } from './UserItem.tsx';

const html = (text: string) => renderToStaticMarkup(createElement(UserItem, { item: { kind: 'user', id: 'u', at: 0, text, images: [] } }));

describe('UserItem', () => {
  it('shows attached files as chips and only the request as text', () => {
    const out = html(withFiles('codex', 'Summarise it', [{ name: 'report.pdf', path: '/Users/me/report.pdf' }]));
    expect(out).toContain('report.pdf');
    expect(out).toContain('title="/Users/me/report.pdf"');
    expect(out).toContain('<div class="t-you-text"><div class="md is-breaks"><p>Summarise it</p></div></div>');
    expect(out).not.toContain('Files mentioned');
  });

  it('shows a plain message as it is', () => {
    expect(html('@not a mention')).toContain('<p>@not a mention</p>');
  });

  it("renders the owner's Markdown safely, keeping their single line breaks", () => {
    const out = html('## What happened\n\nThe **board** broke:\n- one\n- two\n\nFirst line\nsecond line `code`\n\n<img src=x onerror=alert(1)>');
    expect(out).toContain('<h4>What happened</h4>');
    expect(out).toContain('<strong>board</strong>');
    expect(out).toContain('<ul><li>one</li><li>two</li></ul>');
    expect(out).toContain('First line\nsecond line <code>code</code>');
    expect(out).not.toContain('<img');
    expect(out).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('shows a delegated brief compact: its sender, its ask and its summary, the rest behind Show full brief', () => {
    const brief = markBrief('Summary: The knowledge folder became its own zone. Done when sessions inside a project stay in its zone.\n\n## What happened\n\nLong details **here**.\n\n1. **Zoning.**\n   - A session inside a project belongs to its zone.', { from: 'orchestrator', title: 'Keep sub-folders in their project zone' });
    const out = html(brief);
    expect(out).toContain('Brief from the project orchestrator');
    expect(out).toContain('<h3 class="t-brief-ask">Keep sub-folders in their project zone</h3>');
    expect(out).toContain('The knowledge folder became its own zone.');
    expect(out).not.toContain('Long details');
    expect(out).not.toContain('agent-canvas:brief');
    expect(out).toContain('aria-expanded="false"');
    expect(out).toContain('Show full brief');
  });
});
