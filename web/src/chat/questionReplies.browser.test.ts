// Production chat components in an isolated Chromium document. Provider traffic is recorded
// at the renderer boundary and replayed as the same items the Codex adapter reads on reopen.
import fs from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { expect, test } from 'vitest';
import { BrowserInstaller } from '../../../server/browser/install.ts';
import { chromiumLaunchOptions } from '../../../server/browser/driver.ts';
import { TEST_BROWSER_DIR, testBrowserReady } from '../../../server/browser/testBrowser.ts';
import { codexItem } from '../../../server/engines/codex/map.ts';
import type { ChatItem } from '../../../shared/chat.ts';

const fixture = `
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Thread } from './web/src/chat/Thread.tsx';
import { Composer } from './web/src/chat/Composer.tsx';
import { useComposerSuggestion } from './web/src/chat/composerSuggestion.ts';
import { applyUpdate } from './server/engines/chatLog.ts';
function Fixture() {
  const [state, set] = useState(window.initial);
  window.update = u => set(s => applyUpdate(s, u));
  const { suggestion } = useComposerSuggestion(state.items, false, false, false);
  const reply = text => window.deliver('message', text);
  return <main className="chat-screen"><Thread sessionId={state.sessionId} items={state.items} provider="codex" now={100} resting
    onReply={reply} onAnswerQuestion={window.deliver} pickedTool={null} creatureState="idle" />
    <Composer draftId={state.sessionId} provider="codex" blocked={null} models={[]} modes={[]} mode="" model={null}
      onSend={reply} suggestion={suggestion} /></main>;
}
createRoot(document.querySelector('#root')).render(<Fixture />);
`;
const root = path.resolve(import.meta.dirname, '../../..');
const shots = process.env.CHAT_QUESTION_SHOTS;
test.skipIf(!testBrowserReady())('routes each owner answer and previews formatted suggestions through the actual thread and composer', async () => {
  const executable = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  const browser = await chromium.launch(chromiumLaunchOptions(executable!));
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 820 } });
    page.setDefaultTimeout(4000);
    const bundle = await build({ stdin: { contents: fixture, resolveDir: root, loader: 'tsx' },
      bundle: true, write: false, jsx: 'automatic', format: 'esm', define: { 'process.env.NODE_ENV': '"production"' },
      loader: { '.css': 'empty', '.png': 'dataurl', '.svg': 'dataurl', '.webp': 'empty' } });
    const titles = ['Which **layout**?', 'Which `format`?', 'Which theme?'];
    const ask = codexItem({ type: 'agentMessage', id: 'ask-layout', text: '', phase: 'commentary', delivery: null, moderation: null,
      memoryCitation: null, questions: titles.map(title => ({ title, options: null })) }, 1, '')!;
    const ids = titles.map((_, i) => JSON.stringify(['request_user_input_async', ask.id, i]));
    const history: ChatItem[] = [ask];
    const calls: [string, unknown][] = [];
    let reject = true;
    const update = (u: unknown) => page.evaluate(value => (window as any).update(value), u);
    const render = (sessionId: string, items: ChatItem[]) => update({ op: 'reset', state: { sessionId, items } });
    await page.exposeFunction('deliver', async (id: string, value: string | Record<string,string>) => {
      if (reject) { reject = false; throw new Error('Temporarily offline'); }
      calls.push([id, value]);
      const reply: ChatItem = { kind: 'user', at: calls.length + 10, id: 'reply-' + calls.length, images: [],
        text: typeof value === 'string' ? value : Object.values(value).join('\n\n'),
        ...(typeof value === 'object' ? { questionAnswers: value } : {}) };
      history.push(reply);
      await update({ op: 'upsert', item: reply });
    });
    await page.route('http://questions.test/**', route => route.fulfill({ contentType: 'text/html',
      body: '<!doctype html><body class="app"><div id="root"></div></body>' }));
    const open = async () => {
      await page.goto('http://questions.test/');
      for (const file of ['theme.css', 'app.css', 'chat/chat.css', 'widgets/widgets.css']) {
        await page.addStyleTag({ path: path.join(root, 'web/src', file) });
      }
      await page.addStyleTag({ content: 'body{background:var(--panel);color:var(--foreground)}main{display:flex;height:100vh;flex-direction:column}.thread{min-height:0;flex:1}.thread-col{padding:12px}.composer-wrap{flex:none}' });
      await page.evaluate(items => { (window as any).initial = { sessionId: 'fixture', items }; }, history);
      await page.addScriptTag({ type: 'module', content: bundle.outputFiles[0]!.text });
    };
    await open();
    const forms = page.locator('.t-question form[aria-label]');
    await forms.nth(0).getByRole('textbox').fill('Compact');
    await forms.nth(1).getByRole('textbox').fill('**Markdown**');
    const answer = (i: number) => forms.nth(i).getByRole('button', { name: 'Answer', exact: true });
    await answer(1).click();
    await page.getByRole('alert').filter({ hasText: 'Temporarily offline' }).waitFor();
    expect(await forms.count()).toBe(3);
    expect(await forms.nth(1).getByRole('textbox').inputValue()).toBe('**Markdown**');
    await answer(1).evaluate(el => { (el as HTMLButtonElement).click(); (el as HTMLButtonElement).click(); });
    await page.locator('.t-you-text strong').waitFor();
    expect(await forms.count()).toBe(2);
    if (shots) { await fs.mkdir(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, 'middle-answered.png') }); }
    await render('fixture', [ask]); // older snapshot temporarily omits the accepted user message
    expect(await forms.count()).toBe(2);
    await render('other', []);
    await open();
    expect(await forms.count()).toBe(2);
    expect(await forms.first().getByRole('textbox').inputValue()).toBe('Compact');
    await forms.last().getByRole('textbox').fill('Dark');
    await answer(1).click();
    await answer(0).click();
    await page.locator('.t-question.is-answered').waitFor();
    expect(calls).toEqual([[ask.id, { [ids[1]!]: '**Markdown**' }], [ask.id, { [ids[2]!]: 'Dark' }], [ask.id, { [ids[0]!]: 'Compact' }]]);

    const suggestion = '**Review** the release.\n\n- Open the `diff`\n- Check the tests';
    history.push({ kind: 'assistant', id: 'next', at: 20, streaming: false, final: true,
      text: 'Question: Which size?\n\nQuestion: Which style?\n\nQuestion: Which shape?\n\nSuggestion: ' + suggestion + '\n\nSuggestion: Open the changelog.' });
    await render('fixture', history);
    const inputs = page.locator('.wk-answer-form input');
    await inputs.first().fill('Small');
    await inputs.nth(1).fill('**Quiet**');
    await inputs.nth(1).press('Enter');
    await page.locator('.t-you-text strong').filter({ hasText: 'Quiet' }).waitFor();
    expect(await inputs.count()).toBe(2);
    await open();
    expect(await inputs.count()).toBe(2);
    expect(await inputs.first().inputValue()).toBe('Small');
    history.push({ kind: 'assistant', id: 'another-ask', at: 21, final: true, streaming: false, text: 'Question: Which version?' });
    await render('fixture', history);
    expect(await inputs.count()).toBe(3);
    expect(await page.getByRole('button', { name: 'Send suggestion' }).count()).toBe(0);
    expect(await page.locator('.cp-suggestion li').count()).toBe(2);
    expect(await page.locator('article[aria-label="Suggestion"] li code').textContent()).toBe('diff');
    if (shots) await page.locator('main').screenshot({ path: path.join(shots, 'suggestion-preview.png') });
    await page.getByRole('button', { name: 'Next suggestion' }).click();
    expect(await page.locator('.cp-suggestion').textContent()).toBe('Open the changelog.');
    await page.getByRole('button', { name: 'Next suggestion' }).click();
    await page.getByRole('button', { name: 'Use suggestion' }).click();
    expect(await page.locator('textarea').inputValue()).toBe(suggestion);
    expect(calls).toHaveLength(4);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await page.locator('.t-you-text li code').waitFor();
    await page.getByRole('textbox', { name: 'Reply to Which shape?' }).fill('Round');
    await page.getByRole('textbox', { name: 'Reply to Which shape?' }).press('Enter');
    await page.getByRole('textbox', { name: 'Reply to Which version?' }).fill('Two');
    await page.getByRole('textbox', { name: 'Reply to Which version?' }).press('Enter');
    await inputs.first().press('Enter');
    await page.waitForFunction(() => !document.querySelector('.wk-answer-form'));
    expect(calls.slice(3)).toEqual([['message', 'Which style?\n\n**Quiet**'], ['message', suggestion],
      ['message', 'Which shape?\n\nRound'], ['message', 'Which version?\n\nTwo'], ['message', 'Which size?\n\nSmall']]);
  } finally { await browser.close(); }
});
