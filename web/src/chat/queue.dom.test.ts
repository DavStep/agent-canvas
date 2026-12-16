// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { Composer, type ComposerProps } from './Composer.tsx';
import { composerDraft } from './composerDraft.ts';
import { QueuedMessages } from './QueuedMessages.tsx';
import { chatBridge } from '../bridge.ts';
import type { RunView } from '../../../shared/runs.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it.each(['MacIntel', 'Linux'])('steers or queues from keyboard and pointer, preserving independent drafts on %s', async platform => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const editor = composerDraft(platform);
  const send = vi.fn<ComposerProps['onSend']>().mockResolvedValue(undefined);
  const props: ComposerProps = { draftId: platform, editor, suggestion: null, provider: 'codex', autoFocus: true, blocked: null,
    running: true, models: [], model: null, modes: [], mode: '', onSend: send, onStop: vi.fn(), onMode: vi.fn(), onModel: vi.fn() };
  const draw = async (patch: Partial<ComposerProps>) => act(async () => root.render(createElement(Composer, { ...props, ...patch })));
  const key = async (init: KeyboardEventInit) => act(async () => {
    host.querySelector('textarea')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init }));
  });
  const modifier = platform === 'MacIntel' ? { metaKey: true } : { ctrlKey: true };
  const click = async (label: string) => act(async () => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click());
  const type = (text: string) => act(() => editor.edit({ text }));
  Object.defineProperty(navigator, 'platform', { value: platform, configurable: true });
  try {
    await draw({});
    type('one');
    await key({ ...modifier, isComposing: true });
    await key({ ...modifier, keyCode: 229 });
    await key({ ...modifier, shiftKey: true });
    expect(send).not.toHaveBeenCalled();
    await key({});
    expect(send).toHaveBeenLastCalledWith('one', [], undefined, 'steer');
    type('two');
    await key(modifier);
    expect(send).toHaveBeenLastCalledWith('two', [], undefined, 'queue');
    type('three');
    await click('Steer');
    expect(send).toHaveBeenLastCalledWith('three', [], undefined, 'steer');
    type('four');
    send.mockRejectedValueOnce(new Error('offline'));
    await click('Queue');
    await draw({running: false});
    await act(async () => host.querySelector<HTMLButtonElement>('[role=alert] button')!.click());
    expect(send).toHaveBeenLastCalledWith('four', [], undefined, 'queue');
    type('idle');
    await key(modifier);
    expect(send).toHaveBeenLastCalledWith('idle', []);
    await draw({ provider: 'acp', acpSteering: true });
    type('I mean the small ones');
    await key({});
    expect(send).toHaveBeenLastCalledWith('I mean the small ones', [], undefined, 'steer');
    type('next');
    await key(modifier);
    expect(send).toHaveBeenLastCalledWith('next', [], undefined, 'queue');
    for (const patch of [{provider: 'acp' as const, acpSteering: true, waitForAnswer: true}, {provider: 'acp' as const}, {waitForAnswer:true}, {steeringUnavailable:true}]) {
      await draw(patch);
      expect(host.querySelector('[aria-label=Steer]')).toBeNull();
      type('later');
      await key({});
      expect(send).toHaveBeenLastCalledWith('later', [], undefined, 'queue');
    }
    await draw({blocked:'Signed out'});
    type('keep');
    await key(modifier);
    expect(editor.read().draft.text).toBe('keep');
  } finally {
    Reflect.deleteProperty(navigator, 'platform');
    act(() => root.unmount());
    host.remove();
  }
});

it('edits the full held text outside the composer, then steers and removes by revision', async () => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const run: RunView = {id:'r', node:'chat', by:'owner', target:{kind:'session',id:'chat'}, message:true, status:'queued',
    folder:'a', prompt:'preview', reason:'Working', createdAt:1, mode:'all', handOff:false, edges:[], messageVersion:1};
  const action = vi.spyOn(chatBridge,'messageAction').mockImplementation(async op => op.action === 'read' ? 'full text' : undefined);
  const draw = async (edit: boolean, version: number) => act(async () => root.render(createElement(QueuedMessages,
    {session:'chat', runs:[{...run,editing:edit || undefined, messageVersion:version}], blocked:false, canSteer:true})));
  const click = async (label: string) => act(async () => [...host.querySelectorAll('button')].find(b=>b.textContent === label)!.click());
  try {
    await draw(false,1);
    await click('Edit');
    await draw(true,2);
    const edit = host.querySelector('textarea')!;
    expect(edit.value).toBe('full text');
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(edit,'corrected');
      edit.dispatchEvent(new Event('input',{bubbles:true}));
    });
    await click('Save');
    await draw(false,3);
    await click('Steer');
    await click('Remove');
    expect(action.mock.calls.map(([op])=>[op.action,op.version,op.text])).toEqual([
      ['edit',1,undefined],['read',2,undefined],['draft',2,'corrected'],['save',2,'corrected'],['steer',3,undefined],['remove',3,undefined],
    ]);
  } finally { action.mockRestore(); act(() => root.unmount()); host.remove(); }
});
