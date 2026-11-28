import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(path.join(import.meta.dirname, 'listen.swift'), 'utf8');
/** The Swift with its comments taken out, so only code counts. */
const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

describe('the on-device listener (listen.swift)', () => {
  // With macOS voice processing on, AVAudioEngine's input tap delivered only silence: every level
  // 0 and not one word recognised, in every real call (0.2.0 to 0.2.5), so no live words showed
  // in the call composer or in dictation. The same build without it streamed partials word by word.
  // The listener is paused while the agent speaks (speech mode), and realtime calls hold it while
  // the agent's voice plays (voice/heardLine.ts), so it needs no echo cancellation.
  it('does not turn on voice processing, which silences its microphone input', () => {
    expect(code).not.toMatch(/setVoiceProcessingEnabled\s*\(\s*true\s*\)/);
  });

  it('reports partial guesses, each on its own flushed line', () => {
    expect(code).toMatch(/shouldReportPartialResults\s*=\s*true/);
    expect(code).toMatch(/"type":\s*"partial"/);
    expect(code).toMatch(/fflush\(stdout\)/);
  });
});
