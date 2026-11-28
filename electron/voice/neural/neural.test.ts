import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { speechChunks } from '../../../shared/neuralVoices.ts';
import { ALLOWED_HOSTS, KOKORO_VOCAB, LEXICON_FILES, MODEL_FILE, STYLE_FILES, VOICE_FILES, VOICE_FILES_TOTAL, type VoiceFile } from './catalog.ts';
import { downloadFile, type Fetch } from './download.ts';
import { applyStress, EnglishG2P, spell } from './g2p.ts';
import { tokenize } from './kokoro.ts';
import { createNeural, IDLE_MS, type Helper } from './neuralMain.ts';
import { cardinal, numbersToWords, ordinal, year } from './numbers.ts';

// A few words of misaki's British gold lexicon, as the download has them.
const GOLD = {
  certainly: 'sˈɜːtɪnli', three: 'θɹˈiː', session: 'sˈɛʃᵊn', need: 'nˈiːd', you: 'juː', shall: 'ʃˌal', open: 'ˈQpᵊn',
  first: 'fˈɜːst', the: 'ðə', a: 'A', to: 'tuː', am: 'am', canvas: 'kˈanvəs', agent: 'ˈAʤᵊnt', host: 'hˈQst', fail: 'fˈAl',
  read: { DEFAULT: 'ɹˈiːd', VBD: 'ɹˈɛd' }, used: { DEFAULT: 'jˈuːzd', VBD: 'jˈuːst' }, A: 'ˈA', P: 'pˈiː', I: 'ˈI', R: 'ˈɑː',
  twelve: 'twˈɛlv', pound: 'pˈWnd', pounds: 'pˈWndz', fifty: 'fˈɪfti', nineteen: 'nˌIntˈiːn', ninety: 'nˈIntiː', nine: 'nˈIn',
  ten: 'tˈɛn', oh: 'ˈQ', five: 'fˈIv', apple: 'ˈapᵊl', work: 'wˈɜːk', space: 'spˈAs', is: 'ɪz', it: 'ɪt',
};
const g2p = () => new EnglishG2P({ british: true, gold: GOLD, silver: {} });

describe('local voices: reading English as Kokoro wants it (misaki, ported)', () => {
  it('reads words from the lexicon, with misaki’s special cases for a, the and to', () => {
    expect(g2p().phonemize('Certainly. Three sessions need you; shall I open the first?'))
      .toBe('sˈɜːtɪnli. θɹˈiː sˈɛʃᵊnz nˈiːd juː; ʃˌal ˌI ˈQpᵊn ðə fˈɜːst?');
    // "the" before a vowel, "a" as a word, "to" before a consonant.
    expect(g2p().phonemize('the agent')).toBe('ði ˈAʤᵊnt');
    expect(g2p().phonemize('a canvas')).toBe('ɐ kˈanvəs');
    expect(g2p().phonemize('used to read')).toBe('jˈuːst tə ɹˈiːd');
  });

  it('builds plurals, past tenses and -ing forms from their stems', () => {
    expect(g2p().lexicon('sessions')).toBe('sˈɛʃᵊnz');
    expect(g2p().lexicon('failed')).toBe('fˈAld');
    expect(g2p().lexicon('hosted')).toBe('hˈQstɪd');
    expect(g2p().lexicon('opening')).toBe('ˈQpᵊnɪŋ');
  });

  it('spells out short capitals and splits compounds and camel case', () => {
    expect(g2p().phonemize('API')).toBe('ˌApˌiːˈI');
    expect(g2p().phonemize('workspace')).toBe('wˈɜːkspˌAs');
    expect(g2p().phonemize('hostly')).toBe('hˈQstli');
    expect(g2p().phonemize('AppleWork')).toBe('ˈapᵊl wˈɜːk');
  });

  it('reads an unknown word by rule rather than skipping it, stressed on its first vowel', () => {
    const ps = spell('zorblax', true);
    expect(ps.startsWith('zˈɔː')).toBe(true);
    expect(spell('bake', true)).toBe('bˈAk');
    expect(spell('ship', false)).toBe('ʃˈɪp');
  });

  it('applies misaki’s stress rules', () => {
    expect(applyStress('ˈapᵊl', -1)).toBe('ˌapᵊl');
    expect(applyStress('apᵊl', 2)).toBe('ˈapᵊl');
    expect(applyStress('ˈapᵊl', -2)).toBe('apᵊl');
  });

  it('says numbers, money, times and years as words', () => {
    expect(cardinal(1204)).toBe('one thousand two hundred and four');
    expect(cardinal(1204, false)).toBe('one thousand two hundred four');
    expect(ordinal(21)).toBe('twenty-first');
    expect(ordinal(3)).toBe('third');
    expect(year(1999)).toBe('nineteen ninety-nine');
    expect(year(2026)).toBe('twenty twenty-six');
    expect(year(2005)).toBe('two thousand and five');
    expect(numbersToWords('£12.50 at 10:05 in 1999.')).toBe('twelve pounds fifty at ten oh five in nineteen ninety-nine.');
    expect(numbersToWords('$1 and 3.5% of 0.2.13')).toBe('one dollar and three point five percent of zero point two point thirteen');
    expect(numbersToWords('the 2nd of 007')).toBe('the second of zero zero seven');
  });

  it('turns phonemes into Kokoro’s ids, dropping symbols it has none for, at most 510', () => {
    expect(tokenize('ðə.')).toEqual([KOKORO_VOCAB['ð'], KOKORO_VOCAB['ə'], KOKORO_VOCAB['.']]);
    expect(tokenize('a☃b')).toEqual([KOKORO_VOCAB.a, KOKORO_VOCAB.b]);
    expect(tokenize('a'.repeat(900))).toHaveLength(510);
  });
});

describe('local voices: a reply cut into pieces to speak', () => {
  it('starts with a short piece of at least a few words, then gathers whole sentences', () => {
    const text = 'Certainly. Three sessions need you; shall I open the first? Hostly is waiting on an approval to run the tests, and the other two have questions. I can read them out.';
    const chunks = speechChunks(text);
    expect(chunks[0]!.text).toBe('Certainly. Three sessions need you;');
    expect(chunks.length).toBeGreaterThan(1);
    // Every character is in exactly one piece, in order, and the offsets point at it.
    for (const c of chunks) expect(text.slice(c.start, c.end)).toBe(c.text);
    expect(chunks.map((c) => c.text).join(' ')).toBe(text);
    for (const c of chunks.slice(1)) expect(c.text.length).toBeLessThanOrEqual(320);
  });

  it('keeps a short reply whole, and cuts a long run without stops at word boundaries', () => {
    expect(speechChunks('Pinned.')).toEqual([{ text: 'Pinned.', start: 0, end: 7 }]);
    const long = Array.from({ length: 120 }, (_, i) => `word${i}`).join(' ');
    const chunks = speechChunks(long);
    expect(chunks.length).toBeGreaterThan(2);
    for (const c of chunks) { expect(c.text.length).toBeLessThanOrEqual(320); expect(c.text).not.toMatch(/^\S*\d\S* ?$/); }
    expect(chunks.map((c) => c.text).join(' ')).toBe(long);
  });
});

describe('local voices: the catalog', () => {
  it('pins every file to a fixed revision and a checksum, from Hugging Face or GitHub only', () => {
    expect(VOICE_FILES).toHaveLength(1 + 4 + 4);
    for (const f of VOICE_FILES) {
      expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(f.url).toMatch(/\/(resolve|misaki)\/[0-9a-f]{40}\//);
      expect(ALLOWED_HOSTS.some((h) => h.test(new URL(f.url).hostname))).toBe(true);
    }
    expect(MODEL_FILE.size).toBe(92_361_116);
    expect(STYLE_FILES.map((f) => f.name)).toEqual(['bm_george.bin', 'am_michael.bin', 'bf_emma.bin', 'af_heart.bin']);
    expect(LEXICON_FILES.map((f) => f.name)).toContain('gb_gold.json');
    expect(Math.round(VOICE_FILES_TOTAL / 1e6)).toBe(107);
  });
});

let dir: string;
beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), 'ac-voices-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

const bytes = Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 251));
const fileOf = (data: Buffer, name = 'x.bin'): VoiceFile => ({ name, url: 'https://huggingface.co/x/resolve/0000000000000000000000000000000000000000/x.bin', size: data.length, sha256: createHash('sha256').update(data).digest('hex') });
/** A server that honours Range, and can cut a response off after `cut` bytes. */
function server(data: Buffer, opts: { cut?: number; ignoreRange?: boolean } = {}) {
  const calls: (string | undefined)[] = [];
  const fetch: Fetch = async (_url, init) => {
    const range = init.headers.Range;
    calls.push(range);
    const from = range && !opts.ignoreRange ? Number(/bytes=(\d+)-/.exec(range)![1]) : 0;
    let body = data.subarray(from);
    if (opts.cut !== undefined) { body = body.subarray(0, opts.cut); opts.cut = undefined; }
    return new Response(new Uint8Array(body), { status: from > 0 ? 206 : 200 });
  };
  return { fetch, calls };
}

describe('local voices: the download', () => {
  it('checks the file and moves it into place', async () => {
    const f = fileOf(bytes);
    await downloadFile(dir, f, { fetch: server(bytes).fetch });
    expect(await readFile(path.join(dir, f.name))).toEqual(bytes);
    await expect(stat(path.join(dir, `${f.name}.part`))).rejects.toThrow();
  });

  it('picks up where a cut-off download stopped, and still checks the whole file', async () => {
    const f = fileOf(bytes);
    const s = server(bytes, { cut: 1800 });
    await expect(downloadFile(dir, f, { fetch: s.fetch })).rejects.toThrow(/stopped short/);
    expect((await stat(path.join(dir, `${f.name}.part`))).size).toBe(1800);
    await downloadFile(dir, f, { fetch: s.fetch });
    expect(s.calls).toEqual([undefined, 'bytes=1800-']);
    expect(await readFile(path.join(dir, f.name))).toEqual(bytes);
  });

  it('starts again when the server ignores the range', async () => {
    const f = fileOf(bytes);
    await writeFile(path.join(dir, `${f.name}.part`), bytes.subarray(0, 700));
    await downloadFile(dir, f, { fetch: server(bytes, { ignoreRange: true }).fetch });
    expect(await readFile(path.join(dir, f.name))).toEqual(bytes);
  });

  it('throws away a file that does not match its checksum', async () => {
    const f = { ...fileOf(bytes), sha256: '0'.repeat(64) };
    await expect(downloadFile(dir, f, { fetch: server(bytes).fetch })).rejects.toThrow(/checksum/);
    await expect(stat(path.join(dir, `${f.name}.part`))).rejects.toThrow();
    await expect(stat(path.join(dir, f.name))).rejects.toThrow();
  });

  it('fetches nothing from a host outside the catalog’s', async () => {
    const f = { ...fileOf(bytes), url: 'https://example.com/x.bin' };
    const s = server(bytes);
    await expect(downloadFile(dir, f, { fetch: s.fetch })).rejects.toThrow(/Refusing/);
    expect(s.calls).toEqual([]);
  });
});

/** A stand-in for the helper process: answers each request with a little audio. */
function fakeHelper() {
  const spawned: { killed: boolean; got: unknown[] }[] = [];
  const spawn = () => {
    const rec = { killed: false, got: [] as unknown[] };
    spawned.push(rec);
    let onMessage: (m: unknown) => void = () => {};
    const h: Helper = {
      postMessage: (m) => { rec.got.push(m); const r = m as { id: number }; queueMicrotask(() => onMessage({ id: r.id, ok: true, samples: new Float32Array(240) })); },
      on: ((event: string, cb: (x: never) => void) => { if (event === 'message') onMessage = cb as (m: unknown) => void; }) as Helper['on'],
      kill: () => { rec.killed = true; return true; },
    };
    return h;
  };
  return { spawn, spawned };
}

describe('local voices: the main process', () => {
  it('says what is there, and speaks only once everything is downloaded', async () => {
    const h = fakeHelper();
    const n = createNeural({ dir, spawn: h.spawn, push: () => {}, canDownload: true });
    expect((await n.status()).state).toBe('absent');
    await expect(n.speak({ text: 'Hello.', voice: 'butler', speed: 1 })).rejects.toThrow(/not downloaded/);
    expect(h.spawned).toHaveLength(0);
  });

  it('downloads with progress pushed to the page, then is ready', async () => {
    const pushes: string[] = [];
    const small = [fileOf(bytes, 'a.bin'), fileOf(bytes.subarray(0, 1200), 'b.bin')];
    const fetch: Fetch = async (url) => new Response(new Uint8Array(url.endsWith("a") ? bytes : bytes.subarray(0, 1200)), { status: 200 });
    const files = small.map((f, i) => ({ ...f, url: `${f.url}${i === 0 ? '#a' : '#b'}` }));
    const n = createNeural({ dir, spawn: fakeHelper().spawn, push: (s) => pushes.push(s.state), canDownload: true, fetch: (u, init) => fetch(u.endsWith('#a') ? 'a' : 'b', init), files });
    const s = await n.download();
    expect(s).toMatchObject({ state: 'ready', received: 6200, total: 6200 });
    expect(pushes[0]).toBe('downloading');
    expect(pushes.at(-1)).toBe('ready');
  });

  it('loads the helper on first use, speaks one piece at a time, and lets it go when idle', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      // Every file present at its size (the hash was checked when it came in).
      const files = [fileOf(bytes)];
      await writeFile(path.join(dir, files[0]!.name), bytes);
      const h = fakeHelper();
      const n = createNeural({ dir, spawn: h.spawn, push: () => {}, canDownload: true, files });
      expect((await n.status())).toMatchObject({ state: 'ready', loaded: false });
      const samples = await n.speak({ text: 'Certainly.', voice: 'clear', speed: 1.1 });
      expect(samples).toHaveLength(240);
      expect(h.spawned).toHaveLength(1);
      expect(h.spawned[0]!.got[0]).toMatchObject({ type: 'synth', text: 'Certainly.', voice: 'clear', speed: 1.1 });
      await n.speak({ text: 'Again.', voice: 'nobody' as never, speed: 1 });
      expect(h.spawned).toHaveLength(1);
      expect(h.spawned[0]!.got[1]).toMatchObject({ voice: 'butler' });
      vi.advanceTimersByTime(IDLE_MS + 10);
      expect(h.spawned[0]!.killed).toBe(true);
      expect((await n.status()).loaded).toBe(false);
    } finally { vi.useRealTimers(); }
  });

  it('removes the downloaded voices', async () => {
    const files = [fileOf(bytes)];
    await writeFile(path.join(dir, files[0]!.name), bytes);
    const n = createNeural({ dir, spawn: fakeHelper().spawn, push: () => {}, canDownload: true, files });
    expect((await n.status()).state).toBe('ready');
    expect((await n.remove()).state).toBe('absent');
    await expect(stat(dir)).rejects.toThrow();
  });

  it('downloads nothing in the demo, and is unavailable where it cannot run', async () => {
    const demo = createNeural({ dir, spawn: fakeHelper().spawn, push: () => {}, canDownload: false });
    expect((await demo.download()).state).toBe('absent');
    const off = createNeural({ dir, spawn: null, push: () => {}, canDownload: true });
    expect((await off.status()).state).toBe('unavailable');
  });
});
