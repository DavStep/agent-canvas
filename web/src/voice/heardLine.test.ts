import { describe, expect, it, vi } from 'vitest';
import type { HeardEvent, VoiceBridge } from '../../../shared/voice.ts';
import { heardLine } from './heardLine.ts';

/** A voice bridge whose listener is driven by the test: `hear` is the main process pushing a
    HeardEvent, `commands` what the page asked the listener to do. */
function fakeBridge() {
  const listeners = new Set<(e: HeardEvent) => void>();
  const commands: string[] = [];
  const bridge = {
    listen: vi.fn(async (cmd: string) => { commands.push(cmd); }),
    onHeard: (cb: (e: HeardEvent) => void) => { listeners.add(cb); return () => listeners.delete(cb); },
  } as unknown as VoiceBridge;
  const hear = (e: HeardEvent) => listeners.forEach((l) => l(e));
  return { bridge, commands, hear, subscribed: () => listeners.size };
}

describe('heardLine: what the owner is saying, in realtime calls', () => {
  it('without the on-device listener, shows realtime\'s own transcript as it comes', () => {
    const heard: [string, boolean][] = [];
    const line = heardLine((t, d) => heard.push([t, d]), null);
    line.speechStarted();
    line.transcript('What I', false);
    line.transcript('What I meant', true);
    expect(heard).toEqual([['', false], ['What I', false], ['What I meant', true]]);
  });

  it('streams the listener\'s words while the owner is still speaking, then takes realtime\'s final text', () => {
    const f = fakeBridge();
    const heard: [string, boolean][] = [];
    const line = heardLine((t, d) => heard.push([t, d]), { bridge: f.bridge, lang: 'en-US' });
    expect(f.commands).toEqual(['start']);
    // Mid-utterance: realtime has said nothing yet (its transcript comes after the owner stops).
    f.hear({ type: 'partial', text: 'What I meant' });
    f.hear({ type: 'partial', text: 'What I meant more is an overview' });
    expect(heard.at(-1)).toEqual(['What I meant more is an overview', false]);
    // Realtime's voice detection catches up: the words already shown stay.
    line.speechStarted();
    expect(heard.at(-1)).toEqual(['What I meant more is an overview', false]);
    // Its transcript, built up after the fact, never takes the line back to fewer words…
    line.transcript('What I', false);
    expect(heard.at(-1)).toEqual(['What I meant more is an overview', false]);
    // …and its finished text replaces the guess.
    line.transcript('What I meant more is an overview of my card spend.', true);
    expect(heard.at(-1)).toEqual(['What I meant more is an overview of my card spend.', true]);
    // The listener starts a fresh utterance; a late guess at the old one is not shown over the final.
    expect(f.commands.slice(-2)).toEqual(['pause', 'resume']);
    f.hear({ type: 'partial', text: 'What I meant more is an overview of my card' });
    expect(heard.at(-1)).toEqual(['What I meant more is an overview of my card spend.', true]);
    f.hear({ type: 'state', state: 'listening' });
    f.hear({ type: 'partial', text: 'And this week' });
    expect(heard.at(-1)).toEqual(['And this week', false]);
  });

  it('a new utterance clears the last one when realtime hears it first', () => {
    const f = fakeBridge();
    const heard: [string, boolean][] = [];
    const line = heardLine((t, d) => heard.push([t, d]), { bridge: f.bridge, lang: 'en-US' });
    line.transcript('Pin that.', true);
    f.hear({ type: 'state', state: 'listening' });
    line.speechStarted();
    expect(heard.at(-1)).toEqual(['', false]);
  });

  it('is held while the agent speaks or the microphone is muted, so it never shows the agent\'s own words', () => {
    const f = fakeBridge();
    const heard: [string, boolean][] = [];
    const line = heardLine((t, d) => heard.push([t, d]), { bridge: f.bridge, lang: 'en-US' });
    line.hold(true);
    expect(f.commands.at(-1)).toBe('pause');
    f.hear({ type: 'partial', text: 'Hi, what can I do' });
    expect(heard).toEqual([]);
    line.hold(true);
    expect(f.commands.filter((c) => c === 'pause')).toHaveLength(1);
    line.hold(false);
    expect(f.commands.at(-1)).toBe('resume');
    f.hear({ type: 'state', state: 'listening' });
    f.hear({ type: 'partial', text: 'Show me' });
    expect(heard).toEqual([['Show me', false]]);
  });

  it('falls back to realtime\'s transcript when the listener fails, and lets the listener go when it stops', () => {
    const f = fakeBridge();
    const heard: [string, boolean][] = [];
    const line = heardLine((t, d) => heard.push([t, d]), { bridge: f.bridge, lang: 'en-US' });
    f.hear({ type: 'error', code: 'denied', reason: 'Speech recognition is off.' });
    line.transcript('What I', false);
    expect(heard.at(-1)).toEqual(['What I', false]);
    line.stop();
    expect(f.commands.at(-1)).toBe('stop');
    expect(f.subscribed()).toBe(0);
  });
});
