import { describe, expect, it } from 'vitest';
import { VOICE_INSTRUCTIONS, VOICE_MANNER } from '../../server/voice/prompt.ts';
import { DEFAULT_REALTIME_VOICE, REALTIME_VOICES } from '../../shared/voice.ts';
import { createRealtime, PREVIEW_MODEL, sessionConfig } from './realtime.ts';

describe('the realtime voice: a butler\'s manner', () => {
  it('defaults to cedar, one of the voices offered', () => {
    expect((REALTIME_VOICES as readonly string[]).includes(DEFAULT_REALTIME_VOICE)).toBe(true);
    expect(REALTIME_VOICES[0]).toBe(DEFAULT_REALTIME_VOICE);
  });

  it('tells the voice to speak as a discreet English butler, unhurried and short, and no one else', () => {
    expect(VOICE_INSTRUCTIONS).toContain(VOICE_MANNER);
    expect(VOICE_MANNER).toMatch(/English butler/);
    expect(VOICE_MANNER).toMatch(/unhurried/);
    expect(VOICE_MANNER).toMatch(/Certainly/);
    expect(VOICE_MANNER).toMatch(/never theatrical/);
    // It never claims to be a character.
    expect(VOICE_INSTRUCTIONS).not.toMatch(/Sebastian|Jeeves|Alfred|Carson/);
    expect(VOICE_MANNER).toMatch(/no one else/);
  });

  it('mints the call at an unhurried pace in the chosen voice', () => {
    const s = sessionConfig('gpt-realtime', { instructions: () => VOICE_INSTRUCTIONS, tools: () => [] }, { voice: 'cedar' });
    const output = (s.audio as { output: { voice: string; speed: number } }).output;
    expect(output.voice).toBe('cedar');
    expect(output.speed).toBeLessThanOrEqual(1);
  });

  it('previews a voice with the saved key, in the call\'s manner, as an MP3 data URL', async () => {
    const calls: { url: string; body: Record<string, unknown>; auth: string }[] = [];
    const rt = createRealtime({
      readKey: async () => 'sk-test-0123456789',
      instructions: () => '',
      manner: VOICE_MANNER,
      tools: () => [],
      fetch: async (url, init) => {
        calls.push({ url, body: JSON.parse(init.body) as Record<string, unknown>, auth: init.headers.Authorization! });
        return { ok: true, status: 200, text: async () => '', arrayBuffer: async () => new Uint8Array([0x49, 0x44, 0x33]).buffer };
      },
    });
    const url = await rt.preview('cedar', 'Good evening.');
    expect(url).toBe('data:audio/mpeg;base64,SUQz');
    expect(calls[0]!.url).toBe('https://api.openai.com/v1/audio/speech');
    expect(calls[0]!.auth).toBe('Bearer sk-test-0123456789');
    expect(calls[0]!.body).toMatchObject({ model: PREVIEW_MODEL, voice: 'cedar', input: 'Good evening.', instructions: VOICE_MANNER, response_format: 'mp3' });
  });

  it('says what is missing when there is no key, and what failed when the request does', async () => {
    const noKey = createRealtime({ readKey: async () => { throw new Error('none'); }, instructions: () => '', tools: () => [] });
    await expect(noKey.preview('cedar', 'Hello.')).rejects.toThrow(/Add an OpenAI key/);
    const failing = createRealtime({ readKey: async () => 'sk-x', instructions: () => '', tools: () => [], fetch: async () => ({ ok: false, status: 401, text: async () => '{"error":{"message":"Bad key"}}' }) });
    await expect(failing.preview('cedar', 'Hello.')).rejects.toThrow(/401.*Bad key/);
  });
});
