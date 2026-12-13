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
import type { SessionArtifacts } from '../../../shared/artifacts.ts';
import type { ChatItem } from '../../../shared/chat.ts';

// The same wiring as ChatScreen: the questions are a panel attached to the top of the composer.
const fixture = `
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ChatArtifacts } from './web/src/artifacts/ArtifactStrip.tsx';
import { Thread } from './web/src/chat/Thread.tsx';
import { Composer } from './web/src/chat/Composer.tsx';
import { QuestionComposer, useQuestionFlow } from './web/src/chat/QuestionComposer.tsx';
import { proseReply } from './web/src/chat/questionFlow.ts';
import { useComposerSuggestion } from './web/src/chat/composerSuggestion.ts';
import { composerDraft } from './web/src/chat/composerDraft.ts';
import { applyUpdate } from './server/engines/chatLog.ts';
function Fixture() {
  const [state, set] = useState(window.initial);
  window.update = u => set(s => applyUpdate(s, u));
  const { suggestion } = useComposerSuggestion(state.items, false, false, false);
  const reply = text => window.deliver('message', text);
  const q = useQuestionFlow(state.sessionId, state.items, true, true, () => composerDraft(state.sessionId).read().draft.text.trim() !== '');
  const answer = answers => q.flow.request ? window.deliver(q.flow.request.id, answers) : reply(proseReply(q.flow, answers));
  return <main className="chat-screen"><ChatArtifacts key={state.sessionId} sessionId={state.sessionId} sessionName="Fixture" items={state.items} cwd="/work">
    <Thread activeQuestion={q.active} sessionId={state.sessionId} items={state.items} provider="codex" now={100} resting
    asking={!!q.open && !q.open.request} onAnswerApproval={async () => {}} pickedTool={null} creatureState="idle" />
    <Composer draftId={state.sessionId} provider="codex" blocked={null} models={[]} modes={[]} mode="" model={null} onSend={reply} suggestion={suggestion}
      attachment={q.open && <QuestionComposer key={q.open.key} flow={q.open} editor={q.editor} onAnswer={answer}
        folded={q.folded} onFold={q.fold} onUnfold={q.unfold} />} /></ChatArtifacts></main>;
}
createRoot(document.querySelector('#root')).render(<Fixture />);
`;
const root = path.resolve(import.meta.dirname, '../../..');
const shots = process.env.CHAT_QUESTION_SHOTS;
test.skipIf(!testBrowserReady())('asks questions one at a time in the composer and sends every answer together', async () => {
  const executable = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  const browser = await chromium.launch(chromiumLaunchOptions(executable!));
  try {
    const page = await browser.newPage({ viewport: { width: 520, height: 820 } });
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
    await page.exposeFunction('deliver', async (id: string, value: string | Record<string, string>) => {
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
    const open = async (artifacts?: SessionArtifacts) => {
      await page.goto('http://questions.test/');
      for (const file of ['theme.css', 'app.css', 'micro/micro.css', 'chat/chat.css', 'widgets/widgets.css', 'artifacts/artifacts.css']) {
        await page.addStyleTag({ path: path.join(root, 'web/src', file) });
      }
      await page.addStyleTag({ content: 'body{background:var(--panel);color:var(--foreground)}main{display:flex;height:100vh;flex-direction:column}.thread{min-height:0;flex:1}.thread-col{padding:12px}.composer-wrap{flex:none;padding:0 12px 12px}' });
      await page.evaluate(items => { (window as any).initial = { sessionId: 'fixture', items }; }, history);
      if (artifacts) await page.evaluate(record => {
        (window as any).canvasArtifacts = { get: async () => record,
          onCounts: (notify: Function) => notify({ fixture: { walkthrough: true, rev: record.rev, media: record.media.length } }) };
      }, artifacts);
      // Chromium has no Electron protocol. Keep the query (session, original, size) intact.
      await page.addScriptTag({ type: 'module', content: bundle.outputFiles[0]!.text.replaceAll('canvas-media://artifact/', '/artifact/') });
    };
    const snap = async (name: string) => {
      if (!shots) return;
      await fs.mkdir(shots, { recursive: true });
      await page.screenshot({ path: path.join(shots, name) });
    };
    const field = page.locator('.cp-ask textarea');
    const message = page.getByRole('textbox', { name: 'Message Codex' });
    await open();

    // Codex's three open questions: one at a time, nothing sent until the last.
    await page.locator('.cp-ask form[aria-label="Question 1 of 3"]').waitFor();
    // The thread reads the same whoever asked: labelled questions pointing at the composer.
    expect(await page.locator('.t-question.is-pending .t-pq-label').allTextContents()).toEqual(
      ['Question 1 of 3 · answer below', 'Question 2 of 3 · answer below', 'Question 3 of 3 · answer below']);
    await field.fill('Compact');
    await field.press('Enter');
    await page.locator('.cp-ask form[aria-label="Question 2 of 3"]').waitFor();
    await field.fill('**Markdown**');
    await field.press('Enter');
    await page.locator('.cp-ask form[aria-label="Question 3 of 3"]').waitFor();
    expect(calls).toEqual([]);
    await snap('codex-question-3-of-3.png');

    // A reopen keeps the step and every answer typed so far.
    await render('other', []);
    await open();
    await page.locator('.cp-ask form[aria-label="Question 3 of 3"]').waitFor();
    await page.getByRole('button', { name: 'Back' }).click();
    expect(await field.inputValue()).toBe('**Markdown**');
    await field.press('Enter');
    await field.fill('Dark');
    await page.getByRole('button', { name: 'Send answers' }).click();
    await page.getByRole('alert').filter({ hasText: 'Temporarily offline' }).waitFor();
    expect(await field.inputValue()).toBe('Dark');
    await page.getByRole('button', { name: 'Send answers' }).evaluate(el => { (el as HTMLButtonElement).click(); (el as HTMLButtonElement).click(); });
    await page.locator('.t-question.is-answered').waitFor();
    expect(calls).toEqual([[ask.id, { [ids[0]!]: 'Compact', [ids[1]!]: '**Markdown**', [ids[2]!]: 'Dark' }]]);
    expect(await page.locator('.cp-ask').count()).toBe(0);

    // Question paragraphs: options to pick, each question's own suggestion in the field.
    const suggestion = '**Review** the release.\n\n- Open the `diff`\n- Check the tests';
    history.push({ kind: 'assistant', id: 'next', at: 20, streaming: false, final: true,
      text: 'Suggestion: Open the changelog.\n\nQuestion: Which size?\n\n- Small\n- Large\n\nSuggestion: Go with Large.\n\nQuestion: Which style?\n\nSuggestion: ' + suggestion + '\n\nQuestion: Which shape?' });
    // They arrive while the owner is typing a message: a notice on the composer, the draft untouched.
    await message.fill('Half a thought');
    await render('fixture', history);
    await page.locator('.cp-ask-notice').filter({ hasText: '3 questions waiting' }).waitFor();
    expect(await field.isVisible()).toBe(false);
    await snap('prose-folded-while-typing.png');
    await page.locator('.cp-ask-notice').click();
    await page.locator('.cp-ask form[aria-label="Question 1 of 3"]').waitFor();
    expect(await message.inputValue()).toBe('Half a thought');
    expect(await page.locator('.t-reply .t-pq-label').allTextContents()).toEqual(['Suggestion',
      'Question 1 of 3 · answer below', 'Question 2 of 3 · answer below', 'Question 3 of 3 · answer below']);
    await snap('prose-options.png');
    // Typing an answer of one's own switches Other on; a pick switches it off again.
    await field.fill('Somewhere in between');
    expect(await page.getByRole('radio', { name: 'Other', exact: true }).getAttribute('aria-checked')).toBe('true');
    await snap('prose-other.png');
    expect(await page.locator('.cp-q-option.is-on, .cp-q-option').filter({ hasText: 'recommended' }).allTextContents()).toEqual(['Largerecommended']);
    await page.getByRole('radio', { name: 'Large' }).click();
    await page.locator('.cp-ask form[aria-label="Question 2 of 3"]').waitFor();
    expect(await page.locator('.cp-ask .cp-suggestion li').count()).toBe(2);
    await snap('prose-suggestion.png');
    await field.press('Tab');
    expect(await field.inputValue()).toBe(suggestion);
    await field.press('Enter');
    await field.fill('Round');

    // Folded and opened again, it is where it was.
    await page.getByRole('button', { name: 'Hide questions' }).click();
    await page.locator('.cp-ask-notice').click();
    await page.locator('.cp-ask form[aria-label="Question 3 of 3"]').waitFor();
    expect(await field.inputValue()).toBe('Round');
    await page.getByRole('button', { name: 'Send answers' }).click();
    await page.waitForFunction(() => !document.querySelector('.cp-ask'));
    // The owner's own message was never touched.
    expect(await message.inputValue()).toBe('Half a thought');
    expect(calls.slice(1)).toEqual([['message', 'Which size?\n\nLarge\n\nWhich style?\n\n' + suggestion + '\n\nWhich shape?\n\nRound']]);
    expect(await page.locator('.t-reply .t-pq-answer').count()).toBe(3);
    expect(await page.locator('.t-reply .t-pq-answer').first().textContent()).toBe('Large');
    // The Codex request's record reads the same way.
    expect(await page.locator('.t-question .t-pq-answer').allTextContents()).toEqual(['Compact', 'Markdown', 'Dark']);
    await snap('prose-answered.png');

    // A finished answer with a collapsed process and a prose question. Only the
    // inspection button may open the original, and it must not change the answer.
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    await page.route('http://questions.test/artifact/**', route => route.fulfill({ contentType: 'image/png', body: Buffer.from(png, 'base64') }));
    history.splice(0, history.length,
      { kind: 'user', id: 'prompt', text: 'Compare', images: [], at: 1 },
      { kind: 'tool', id: 'check', name: 'shell', tool: 'command', target: 'render', status: 'done', exitCode: 0, output: 'OK', diffs: [], at: 2 },
      { kind: 'tool', id: 'image', name: 'exec', tool: 'other', target: '', status: 'done', exitCode: null, output: 'OK', diffs: [], at: 3,
        media: [{ kind: 'image', src: 'data:image/png;base64,' + png }] },
      { kind: 'assistant', id: 'answer', text: '![Compare](/work/both.png)\n\nQuestion: Which one?\n\n- Light\n- Dark', final: true, streaming: false, at: 4 });
    const artifacts: SessionArtifacts = { sessionId: 'fixture', dir: '/saved', rev: 1, plan: null, tasks: null, files: [], comments: [],
      walkthrough: { source: 'manifest', title: 'Options', itemId: 'answer', media: ['dark', 'both', 'tool'], checks: [], at: 4 },
      media: [
        { id: 'dark', name: 'dark.png', kind: 'image', from: 'saved', itemId: 'answer', at: 4,
          option: { requestId: 'answer', questionId: '["answer",1]', label: 'Dark' } },
        { id: 'both', name: 'both.png', kind: 'image', from: '/work/both.png', itemId: 'answer', at: 4 },
        { id: 'tool', name: 'preview.png', kind: 'image', from: 'saved', itemId: 'image', sourceSlot: 0, at: 3 },
      ] };
    await open(artifacts);
    const inspect = page.getByRole('button', { name: 'Inspect Dark' });
    const notice = page.locator('.cp-ask-notice');
    await notice.or(inspect).waitFor();
    if (await notice.isVisible()) await notice.click();
    await inspect.waitFor();
    expect(await page.locator('.t-process-toggle').getAttribute('aria-expanded')).toBe('false');
    expect(await page.locator('.thread .af-gallery img').count()).toBe(2);
    expect(await page.locator('.thread [data-chat-media], button button').count()).toBe(0);
    await field.fill('Keep my draft');
    await inspect.press('Enter');
    const original = page.locator('dialog img');
    await original.waitFor();
    expect(await original.getAttribute('src')).toContain('session=fixture&media=dark&size=full');
    await page.keyboard.press('Escape');
    await inspect.and(page.locator(':focus')).waitFor();
    expect(await field.inputValue()).toBe('Keep my draft');
    await page.getByRole('button', { name: 'Hide questions' }).click();
    await page.getByRole('button', { name: 'Open Dark' }).waitFor();
    expect(await page.locator('img[src*="media=dark"]').count()).toBe(1);
    await open(artifacts);
    await page.locator('.cp-ask-notice').click();
    await inspect.waitFor();
    expect(await field.inputValue()).toBe('Keep my draft');
    expect(await page.locator('img[src*="media=dark"]').count()).toBe(1);
    await page.getByRole('radio', { name: 'Light' }).press('ArrowDown');
    expect(await page.getByRole('radio', { name: 'Dark' }).evaluate(el => el === document.activeElement)).toBe(true);
    await inspect.click();
    await original.waitFor();
    await page.keyboard.press('Escape');
    await inspect.and(page.locator(':focus')).waitFor();
    expect(await field.inputValue()).toBe('Keep my draft');
    expect(calls).toHaveLength(2);
    // A later read of an already answered turn keeps the previews outside Process.
    history.push({ kind: 'user', id: 'reply', text: 'Which one?\n\nDark', images: [], at: 5 });
    await open(artifacts);
    await page.getByRole('button', { name: 'Open Dark' }).waitFor();
    expect(await page.locator('.t-pq-answer').textContent()).toBe('Dark');
    expect(await page.locator('.cp-ask, [data-chat-media]').count()).toBe(0);
    expect(await page.locator('.af-gallery img').count()).toBe(3);
  } finally { await browser.close(); }
}, 30_000);
