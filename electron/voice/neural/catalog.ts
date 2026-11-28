// What the local voices download on first use, from fixed revisions, each file checked against
// its SHA-256 before it is used (download.ts). Nothing here ships in the app or in git. Licences
// and the reasons for each choice: docs/voices.md.
import { NEURAL_VOICES } from '../../../shared/neuralVoices.ts';

export interface VoiceFile {
  /** The name it is kept under in the voices folder. */
  name: string;
  url: string;
  size: number;
  sha256: string;
}

/** onnx-community/Kokoro-82M-v1.0-ONNX (Apache-2.0), the 8-bit model: the fastest here on Apple
    silicon's CPU (about 0.15 s per second of speech under load, against 0.3 s for fp32 and fp16). */
const KOKORO = 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231';
/** hexgrad/misaki (Apache-2.0): the gold and silver pronunciation lexicons Kokoro was trained on. */
const MISAKI = 'https://raw.githubusercontent.com/hexgrad/misaki/fba1236595f2d2bf21d414ba6e57d25256afada3/misaki/data';

export const MODEL_FILE: VoiceFile = {
  name: 'kokoro-v1.0-q8.onnx', url: `${KOKORO}/onnx/model_quantized.onnx`, size: 92_361_116,
  sha256: 'fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478',
};

/** Each offered voice's style file (Kokoro's voices/<name>.bin: 510 × 256 float32). */
const STYLE_SHA: Record<string, string> = {
  bm_george: 'c4b235a4c1f2cd3b939fed08b899ce9385638b763f7b73a59616c4fc9bd6c9bc',
  am_michael: '1d1f21dd8da39c30705cd4c75d039d265e9bc4a2a93ed09bc9e1b1225eb95ba1',
  bf_emma: '669fe0647f9dd04fcab92f1439a40eeb4c8b4ab1f82e4996fe3d918ce4a63b73',
  af_heart: 'd583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b',
};
export const STYLE_FILES: VoiceFile[] = NEURAL_VOICES.map((v) => ({
  name: `${v.kokoro}.bin`, url: `${KOKORO}/voices/${v.kokoro}.bin`, size: 522_240, sha256: STYLE_SHA[v.kokoro]!,
}));

export const LEXICON_FILES: VoiceFile[] = [
  { name: 'gb_gold.json', url: `${MISAKI}/gb_gold.json`, size: 2_838_552, sha256: '29e62f4b60261c88f7f3c2c7811ca3825978948090b72d2b27d565b729282f71' },
  { name: 'gb_silver.json', url: `${MISAKI}/gb_silver.json`, size: 3_663_898, sha256: '48131e2d92ccc41655f4543e87e0f938e71463eb5a54be7f0693bb712ebb6bce' },
  { name: 'us_gold.json', url: `${MISAKI}/us_gold.json`, size: 3_000_469, sha256: 'dc414872a49a28ae6c141463d502fd945f3b2fde040484fdc47d00cc4612686f' },
  { name: 'us_silver.json', url: `${MISAKI}/us_silver.json`, size: 3_099_517, sha256: 'de8f67be911bb6c659187b4a65fd966b6a30e56350e0f790d763210b053ac475' },
];

export const VOICE_FILES: VoiceFile[] = [MODEL_FILE, ...STYLE_FILES, ...LEXICON_FILES];
export const VOICE_FILES_TOTAL = VOICE_FILES.reduce((n, f) => n + f.size, 0);

/** The hosts files may come from (and be redirected to, for Hugging Face's CDN). */
export const ALLOWED_HOSTS = [/^huggingface\.co$/, /(^|\.)hf\.co$/, /^cdn-lfs[\w.-]*\.huggingface\.co$/, /^raw\.githubusercontent\.com$/];

/** Kokoro's phoneme vocabulary (the model's tokenizer.json): each symbol's input id. */
export const KOKORO_VOCAB: Record<string, number> = {
  $: 0, ';': 1, ':': 2, ',': 3, '.': 4, '!': 5, '?': 6, '—': 9, '…': 10, '"': 11, '(': 12, ')': 13, '“': 14, '”': 15, ' ': 16,
  '̃': 17, ʣ: 18, ʥ: 19, ʦ: 20, ʨ: 21, ᵝ: 22, ꭧ: 23, A: 24, I: 25, O: 31, Q: 33, S: 35, T: 36, W: 39, Y: 41, ᵊ: 42,
  a: 43, b: 44, c: 45, d: 46, e: 47, f: 48, h: 50, i: 51, j: 52, k: 53, l: 54, m: 55, n: 56, o: 57, p: 58, q: 59, r: 60,
  s: 61, t: 62, u: 63, v: 64, w: 65, x: 66, y: 67, z: 68, ɑ: 69, ɐ: 70, ɒ: 71, æ: 72, β: 75, ɔ: 76, ɕ: 77, ç: 78, ɖ: 80,
  ð: 81, ʤ: 82, ə: 83, ɚ: 85, ɛ: 86, ɜ: 87, ɟ: 90, ɡ: 92, ɥ: 99, ɨ: 101, ɪ: 102, ʝ: 103, ɯ: 110, ɰ: 111, ŋ: 112, ɳ: 113,
  ɲ: 114, ɴ: 115, ø: 116, ɸ: 118, θ: 119, œ: 120, ɹ: 123, ɾ: 125, ɻ: 126, ʁ: 128, ɽ: 129, ʂ: 130, ʃ: 131, ʈ: 132, ʧ: 133,
  ʊ: 135, ʋ: 136, ʌ: 138, ɣ: 139, ɤ: 140, χ: 142, ʎ: 143, ʒ: 147, ʔ: 148, ˈ: 156, ˌ: 157, ː: 158, ʰ: 162, ʲ: 164, '↓': 169,
  '→': 171, '↗': 172, '↘': 173, ᵻ: 177,
};
