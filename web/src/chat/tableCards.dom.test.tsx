// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AssistantItem } from './items/AssistantItem.tsx';
import { parseWidget } from '../../../shared/widgets/schema.ts';
import { BlockView } from '../widgets/Widget.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => { host = document.body.appendChild(document.createElement('div')); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const source = [
  'Status | Capability | What it means',
  ':--- | --- | ---:',
  '**Already in place.** | Memory | Agents can share [lessons](https://example.test) across the project and remember each decision.',
  '**Partial.** | Handoffs | One worker passes a result to another worker with `a|b` or x\\|y.',
].join('\n');
function answer(text: string, streaming = false) {
  act(() => root.render(<AssistantItem item={{ kind: 'assistant', id: 'reply', text, streaming, at: 0 }} onReply={async () => {}} />));
}
function click(label: string) {
  const control = [...host.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') || b.textContent) === label);
  expect(control, label).toBeDefined();
  act(() => control!.click());
}
const count = () => host.querySelector('.wk-carousel-count')?.textContent;

it('adapts a completed answer including reply blocks and retains original Markdown, inline semantics and current row', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  answer(source, true);
  expect(host.querySelector('table')).toBeTruthy();
  answer(source + '\n\nQuestion: Which one?');
  expect(count()).toBe('1 / 2');
  const first = host.querySelector('.wk-carousel-slide:not([inert])')!;
  expect(first.querySelector('h3')?.textContent).toBe('Memory');
  expect(first.querySelector('.md-table-state')?.textContent).toBe('Already in place.');
  expect(first.querySelector('a')?.href).toBe('https://example.test/');
  const track = host.querySelector<HTMLElement>('.wk-carousel-track')!;
  act(() => track.dispatchEvent(new KeyboardEvent('keydown', { key:'ArrowRight', bubbles:true })));
  expect(count()).toBe('2 / 2');
  click('View as table');
  expect(host.querySelectorAll('tbody tr')).toHaveLength(2);
  expect(host.querySelector('th.is-right')?.textContent).toBe('What it means');
  await act(async () => { click('Copy table as Markdown'); });
  expect(writeText).toHaveBeenCalledWith(source);
  click('View as cards');
  expect(count()).toBe('2 / 2');
  expect(host.querySelector('.wk-carousel-slide:not([inert]) code')?.textContent).toBe('a|b');
});

it('keeps numeric and short rows as a grid, and adapts mixed prose only while its rendered grid overflows', () => {
  let width = 340;
  let resize = () => {};
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resize = callback; }
    observe() {} disconnect() {}
  });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => width);
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(520);
  answer('Item | Value\n---|---\nA | 300\nB | x');
  expect(count()).toBeUndefined();
  answer('Item | Note\n---|---\nA | Read the existing report\nB | Check the latest measurements');
  expect(count()).toBe('1 / 2');
  width = 620;
  act(() => resize());
  expect(count()).toBeUndefined();
  width = 310;
  act(() => resize());
  expect(count()).toBe('1 / 2');
});

it('accepts a homogeneous widget carousel and draws its pages through the existing kit', () => {
  const items = ['One','Two','Three'].map(markdown => ({type:'text' as const, markdown}));
  const parsed = parseWidget({blocks:[{type:'carousel',items}]});
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) return;
  act(() => root.render(<BlockView block={parsed.blocks[0]!} />));
  click('Next card');
  expect(count()).toBe('2 / 3');
  expect(host.querySelector('.wk-carousel-slide:not([inert]) .wk-text')?.textContent).toBe('Two');
  expect(parseWidget({blocks:[{type:'carousel',items:items.slice(1)}]}).ok).toBe(false);
  expect(parseWidget({blocks:[{type:'carousel',items:[...items,{type:'stats',items:[{label:'N',value:'1'}]}]}]}).ok).toBe(false);
});
