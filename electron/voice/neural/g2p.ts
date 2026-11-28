// English text to the phonemes Kokoro reads (kokoro.ts). A port of the parts of misaki's English
// G2P (github.com/hexgrad/misaki, Apache-2.0, misaki/en.py) that matter for an assistant's
// replies: its gold and silver lexicons (downloaded with the voices, catalog.ts), its special
// cases for "a", "the", "to" and friends, stress, and its -s, -ed and -ing rules. Where misaki
// asks spaCy for parts of speech, this takes each word's usual reading; where it falls back to a
// neural network or espeak-ng for an unknown word, this splits compounds and suffixes, spells out
// short capitals ("API") and, last, reads the spelling by rule (fallback below). No espeak-ng, so
// nothing here is GPL.
import { numbersToWords } from './numbers.ts';

/** A lexicon file: a word to its phonemes, or, for a heteronym, its readings by part of speech
    (DEFAULT always there). */
export type Lexicon = Record<string, string | Record<string, string | null>>;

const PRIMARY = 'ˈ';
const SECONDARY = 'ˌ';
const STRESSES = PRIMARY + SECONDARY;
const VOWELS = new Set('AIOQWYaiuæɑɒɔəɛɜɪʊʌᵻ');
const CONSONANTS = new Set('bdfhjklmnpstvwzðŋɡɹɾʃʒʤʧθ');
const DIPHTHONGS = new Set('AIOQWYʤʧ');
const US_TAUS = new Set('AIOWYiuæɑəɛɪɹʊʌ');
/** Punctuation the model has tokens for. */
const PUNCTS = new Set(';:,.!?—…"“”()');
const NON_QUOTE_PUNCTS = new Set(';:,.!?—…');
const LEXICON_CHAR = /^[A-Za-z']+$/;

/** misaki's apply_stress: moves, adds or strips stress marks by the word's emphasis. */
export function applyStress(ps: string, stress: number | null): string {
  const restress = (s: string) => {
    const chars = [...s];
    const placed: { at: number; c: string }[] = chars.map((c, i) => ({ at: i, c }));
    for (let i = 0; i < chars.length; i++) {
      if (!STRESSES.includes(chars[i]!)) continue;
      const j = chars.findIndex((c, k) => k >= i && VOWELS.has(c));
      if (j >= 0) placed[i]!.at = j - 0.5;
    }
    return placed.sort((a, b) => a.at - b.at).map((p) => p.c).join('');
  };
  const hasVowel = [...ps].some((c) => VOWELS.has(c));
  const hasStress = [...STRESSES].some((s) => ps.includes(s));
  if (stress === null) return ps;
  if (stress < -1) return ps.replaceAll(PRIMARY, '').replaceAll(SECONDARY, '');
  if (stress === -1 || ((stress === 0 || stress === -0.5) && ps.includes(PRIMARY))) return ps.replaceAll(SECONDARY, '').replaceAll(PRIMARY, SECONDARY);
  if ((stress === 0 || stress === 0.5 || stress === 1) && !hasStress) return hasVowel ? restress(SECONDARY + ps) : ps;
  if (stress >= 1 && !ps.includes(PRIMARY) && ps.includes(SECONDARY)) return ps.replaceAll(SECONDARY, PRIMARY);
  if (stress > 1 && !hasStress) return hasVowel ? restress(PRIMARY + ps) : ps;
  return ps;
}

const stressWeight = (ps: string) => [...ps].reduce((n, c) => n + (DIPHTHONGS.has(c) ? 2 : 1), 0);

/** What follows a word, for "the" (ði before a vowel) and "to" (tʊ). */
interface Context { futureVowel: boolean | null; futureTo: boolean }

/** misaki's grow_dictionary: "Paris" also answers "paris", and "canvas" "Canvas". */
function grow(d: Lexicon): Map<string, Lexicon[string]> {
  const out = new Map<string, Lexicon[string]>();
  for (const [k, v] of Object.entries(d)) {
    if (k.length < 2) continue;
    const lower = k.toLowerCase();
    const cap = lower.charAt(0).toUpperCase() + lower.slice(1);
    if (k === lower) { if (k !== cap) out.set(cap, v); }
    else if (k === cap) out.set(lower, v);
  }
  for (const [k, v] of Object.entries(d)) out.set(k, v);
  return out;
}

export class EnglishG2P {
  readonly british: boolean;
  private gold: Map<string, Lexicon[string]>;
  private silver: Map<string, Lexicon[string]>;

  constructor(opts: { british: boolean; gold: Lexicon; silver: Lexicon }) {
    this.british = opts.british;
    this.gold = grow(opts.gold);
    this.silver = grow(opts.silver);
  }

  /** Phonemes for a reply (or a sentence of one): words split by spaces, punctuation kept. */
  phonemize(text: string): string {
    const prepared = numbersToWords(normalize(text), this.british);
    const tokens = tokenize(prepared);
    let ctx: Context = { futureVowel: null, futureTo: false };
    const out: string[] = new Array(tokens.length);
    for (let i = tokens.length - 1; i >= 0; i--) {
      const t = tokens[i]!;
      if (t.punct) {
        out[i] = t.text;
        if (NON_QUOTE_PUNCTS.has(t.text)) ctx = { futureVowel: null, futureTo: false };
        continue;
      }
      const ps = this.wordPhonemes(t.text, ctx);
      out[i] = ps;
      ctx = nextContext(ctx, ps, t.text);
    }
    let result = '';
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i]!;
      const ps = out[i]!;
      if (!ps) continue;
      const opening = t.punct && '(“'.includes(ps);
      const glued = t.punct && !opening && ps !== '—';
      if (result && !glued && !result.endsWith('(') && !result.endsWith('“')) result += ' ';
      result += ps;
    }
    // Kokoro 1.0 was trained with T for the flap and t for the glottal stop.
    return result.replaceAll('ɾ', 'T').replaceAll('ʔ', 't').replace(/\s+/g, ' ').trim();
  }

  /** One word (letters, maybe joined by hyphens or in camelCase). */
  private wordPhonemes(word: string, ctx: Context): string {
    const whole = this.lexicon(word, ctx);
    if (whole !== null) return whole;
    const parts = subtokens(word);
    if (parts.length > 1) {
      // Read right to left, so each part knows what follows it.
      const ps: string[] = [];
      let c = ctx;
      for (let i = parts.length - 1; i >= 0; i--) {
        const p = this.lexicon(parts[i]!, c) ?? this.fallback(parts[i]!);
        ps.unshift(p);
        c = nextContext(c, p, parts[i]!);
      }
      return ps.filter(Boolean).join(' ');
    }
    return this.fallback(word);
  }

  /** misaki's Lexicon.__call__ for a word made of letters; null when nothing in the lexicon fits. */
  lexicon(raw: string, ctx: Context = { futureVowel: null, futureTo: false }): string | null {
    const word = raw.replaceAll('‘', "'").replaceAll('’', "'");
    if (!LEXICON_CHAR.test(word)) return null;
    const stress = word === word.toLowerCase() ? null : word === word.toUpperCase() ? 2 : 0.5;
    const ps = this.getWord(word, stress, ctx);
    return ps === null ? null : ps;
  }

  private getWord(word: string, stress: number | null, ctx: Context): string | null {
    const special = this.specialCase(word, ctx);
    if (special !== null) return special;
    const wl = word.toLowerCase();
    if (word.length > 1 && word.replaceAll("'", '').length > 0 && word !== wl && !this.gold.has(word) && !this.silver.has(word)
      && (word === word.toUpperCase() ? word.length > 4 || !this.letters(word) : word.slice(1) === word.slice(1).toLowerCase())
      && (this.gold.has(wl) || this.silver.has(wl) || this.stemS(wl, stress, ctx) || this.stemEd(wl, stress, ctx) || this.stemIng(wl, stress, ctx))) {
      word = wl;
    }
    if (this.isKnown(word)) return this.lookup(word, stress, ctx);
    if (word.endsWith("s'") && this.isKnown(`${word.slice(0, -2)}'s`)) return this.lookup(`${word.slice(0, -2)}'s`, stress, ctx);
    if (word.endsWith("'") && this.isKnown(word.slice(0, -1))) return this.lookup(word.slice(0, -1), stress, ctx);
    return this.stemS(word, stress, ctx) ?? this.stemEd(word, stress, ctx) ?? this.stemIng(word, stress === null ? 0.5 : stress, ctx);
  }

  private specialCase(word: string, ctx: Context): string | null {
    switch (word) {
      case 'a': case 'A': return word === 'A' && ctx.futureVowel === null ? `${PRIMARY}A` : 'ɐ';
      case 'am': case 'Am': return ctx.futureVowel === null || word !== 'am' ? this.goldString('am') : 'ɐm';
      case 'an': case 'An': return 'ɐn';
      case 'I': return `${SECONDARY}I`;
      case 'to': case 'To': return ctx.futureVowel === null ? this.goldString('to') : ctx.futureVowel ? 'tʊ' : 'tə';
      case 'in': case 'In': return `${ctx.futureVowel === null ? PRIMARY : ''}ɪn`;
      case 'the': case 'The': return ctx.futureVowel === true ? 'ði' : 'ðə';
      case 'used': case 'Used': {
        const e = this.gold.get('used');
        if (e && typeof e === 'object') return (ctx.futureTo ? e.VBD : e.DEFAULT) ?? null;
        return null;
      }
      default: return null;
    }
  }

  private goldString(w: string): string | null {
    const e = this.gold.get(w);
    return typeof e === 'string' ? e : e ? e.DEFAULT ?? null : null;
  }

  /** misaki's get_NNP: a name the lexicon lacks, said letter by letter ("API", "CLI"). */
  private letters(word: string): string | null {
    const ps: string[] = [];
    for (const c of word) {
      if (!/[A-Za-z]/.test(c)) continue;
      const p = this.gold.get(c.toUpperCase());
      if (typeof p !== 'string') return null;
      ps.push(p);
    }
    if (!ps.length) return null;
    const joined = applyStress(ps.join(''), 0);
    const at = joined.lastIndexOf(SECONDARY);
    return at < 0 ? joined : joined.slice(0, at) + PRIMARY + joined.slice(at + 1);
  }

  private isKnown(word: string): boolean {
    if (this.gold.has(word) || this.silver.has(word)) return true;
    if (!/^[A-Za-z']+$/.test(word) || /'/.test(word)) return false;
    if (word.length === 1) return true;
    if (word === word.toUpperCase() && this.gold.has(word.toLowerCase())) return true;
    return word.slice(1) === word.slice(1).toUpperCase();
  }

  private lookup(word: string, stress: number | null, ctx: Context | null): string | null {
    let allCaps = false;
    if (word === word.toUpperCase() && !this.gold.has(word)) {
      allCaps = word.length > 1;
      word = word.toLowerCase();
    }
    let ps: Lexicon[string] | undefined | null = this.gold.get(word);
    if (ps === undefined && !allCaps) ps = this.silver.get(word);
    if (ps && typeof ps === 'object') {
      const forms = ps;
      ps = ctx && ctx.futureVowel === null && 'None' in forms ? forms.None : forms.DEFAULT;
    }
    // Short capitals are initials ("API", "PR", "US"); longer ones a shouted word.
    if (allCaps && word.length <= 4) ps = null;
    if (ps === undefined || ps === null || (allCaps && !ps.includes(PRIMARY))) {
      const spelled = this.letters(word);
      if (spelled !== null) return spelled;
      if (ps === undefined || ps === null) return null;
    }
    return applyStress(ps, stress);
  }

  private s(stem: string | null): string | null {
    if (!stem) return null;
    const last = stem.at(-1)!;
    if ('ptkfθ'.includes(last)) return `${stem}s`;
    if ('szʃʒʧʤ'.includes(last)) return `${stem}${this.british ? 'ɪ' : 'ᵻ'}z`;
    return `${stem}z`;
  }

  private stemS(word: string, stress: number | null, ctx: Context): string | null {
    if (word.length < 3 || !word.endsWith('s')) return null;
    let stem: string;
    if (!word.endsWith('ss') && this.isKnown(word.slice(0, -1))) stem = word.slice(0, -1);
    else if ((word.endsWith("'s") || (word.length > 4 && word.endsWith('es') && !word.endsWith('ies'))) && this.isKnown(word.slice(0, -2))) stem = word.slice(0, -2);
    else if (word.length > 4 && word.endsWith('ies') && this.isKnown(`${word.slice(0, -3)}y`)) stem = `${word.slice(0, -3)}y`;
    else return null;
    return this.s(this.lookup(stem, stress, ctx));
  }

  private ed(stem: string | null): string | null {
    if (!stem) return null;
    const last = stem.at(-1)!;
    if ('pkfθʃsʧ'.includes(last)) return `${stem}t`;
    if (last === 'd') return `${stem}${this.british ? 'ɪ' : 'ᵻ'}d`;
    if (last !== 't') return `${stem}d`;
    if (this.british || stem.length < 2) return `${stem}ɪd`;
    if (US_TAUS.has(stem.at(-2)!)) return `${stem.slice(0, -1)}ɾᵻd`;
    return `${stem}ᵻd`;
  }

  private stemEd(word: string, stress: number | null, ctx: Context): string | null {
    if (word.length < 4 || !word.endsWith('d')) return null;
    let stem: string;
    if (!word.endsWith('dd') && this.isKnown(word.slice(0, -1))) stem = word.slice(0, -1);
    else if (word.length > 4 && word.endsWith('ed') && !word.endsWith('eed') && this.isKnown(word.slice(0, -2))) stem = word.slice(0, -2);
    else return null;
    return this.ed(this.lookup(stem, stress, ctx));
  }

  private ing(stem: string | null): string | null {
    if (!stem) return null;
    if (this.british) { if ('əː'.includes(stem.at(-1)!)) return null; }
    else if (stem.length > 1 && stem.at(-1) === 't' && US_TAUS.has(stem.at(-2)!)) return `${stem.slice(0, -1)}ɾɪŋ`;
    return `${stem}ɪŋ`;
  }

  private stemIng(word: string, stress: number | null, ctx: Context): string | null {
    if (word.length < 5 || !word.endsWith('ing')) return null;
    let stem: string;
    if (word.length > 5 && this.isKnown(word.slice(0, -3))) stem = word.slice(0, -3);
    else if (this.isKnown(`${word.slice(0, -3)}e`)) stem = `${word.slice(0, -3)}e`;
    else if (word.length > 5 && /([bcdgklmnprstvxz])\1ing$|cking$/.test(word) && this.isKnown(word.slice(0, -4))) stem = word.slice(0, -4);
    else return null;
    return this.ing(this.lookup(stem, stress, ctx));
  }

  /** A word no lexicon rule reads: short capitals spelled out, then a compound of two known
      words, a known word and a common suffix, and last the spelling read by rule. */
  fallback(word: string): string {
    const w = word.replaceAll("'", '');
    if (!/[A-Za-z]/.test(w)) return '';
    if (w === w.toUpperCase() && w.length <= 5) return this.letters(w) ?? spell(w, this.british);
    const lower = w.toLowerCase();
    for (const [suffix, ps] of SUFFIXES) {
      if (lower.length - suffix.length < 3 || !lower.endsWith(suffix)) continue;
      const stem = this.lexicon(lower.slice(0, -suffix.length));
      if (stem !== null) return stem + (this.british ? ps : ps.replaceAll('ː', '').replaceAll('Q', 'O'));
    }
    for (let i = lower.length - 3; i >= 3; i--) {
      const a = this.lexicon(lower.slice(0, i));
      const b = a === null ? null : this.lexicon(lower.slice(i));
      if (a !== null && b !== null) return `${a}${applyStress(b, -1)}`;
    }
    return spell(lower, this.british);
  }
}

const SUFFIXES: [string, string][] = [
  ['ly', 'li'], ['ness', 'nəs'], ['less', 'ləs'], ['ful', 'fəl'], ['ment', 'mənt'], ['able', 'əbᵊl'],
  ['ish', 'ɪʃ'], ['ism', 'ɪzəm'], ['ist', 'ɪst'], ['ity', 'ɪti'], ['er', 'ə'], ['ers', 'əz'], ['y', 'i'],
];

/** Who comes next, for the word before. */
function nextContext(ctx: Context, ps: string, word: string): Context {
  let futureVowel = ctx.futureVowel;
  for (const c of ps) {
    if (NON_QUOTE_PUNCTS.has(c)) { futureVowel = null; break; }
    if (VOWELS.has(c)) { futureVowel = true; break; }
    if (CONSONANTS.has(c)) { futureVowel = false; break; }
  }
  return { futureVowel, futureTo: word === 'to' || word === 'To' || word === 'TO' };
}

/** Quotes, dashes and odd characters as the tokenizer wants them. */
function normalize(text: string): string {
  return text.normalize('NFKC')
    .replace(/[‘’`´]/g, "'")
    .replace(/\s+[-–—]+\s+|--+/g, ' — ')
    .replace(/[–]/g, '-')
    .replace(/\.{3,}/g, '…')
    .replace(/(\w)\/(\w)/g, '$1 slash $2')
    .replace(/[_*~^|<>{}[\]\\]/g, ' ');
}

interface Token { text: string; punct: boolean }

/** Words (with inner apostrophes and hyphens) and the punctuation the model reads. */
function tokenize(text: string): Token[] {
  const out: Token[] = [];
  const re = /[\p{L}\p{N}]+(?:['-][\p{L}\p{N}]+)*'?|[;:,.!?—…"“”()]/gu;
  for (const m of text.matchAll(re)) {
    const t = m[0];
    if (PUNCTS.has(t)) out.push({ text: t === '"' ? (out.filter((x) => x.text === '“').length > out.filter((x) => x.text === '”').length ? '”' : '“') : t, punct: true });
    else out.push({ text: t, punct: false });
  }
  return out;
}

/** "GitHub" is "Git" and "Hub"; "e-mail" is "e" and "mail". */
function subtokens(word: string): string[] {
  return word.split('-').flatMap((p) => p.match(/\p{Lu}+(?=\p{Lu}\p{Ll})|\p{Lu}?\p{Ll}+|\p{Lu}+|\p{N}+/gu) ?? []).filter(Boolean);
}

// ---- reading a spelling by rule ----

type Rule = [string, string, string?];
/** Graphemes to phonemes, longest first. GB/US differ in r and a few vowels (marked R and V). */
const RULES: Rule[] = [
  ['tion', 'ʃən'], ['sion', 'ʒən'], ['ture', 'ʧəR'], ['ough', 'ɔː'], ['augh', 'ɔː'], ['eigh', 'A'], ['igh', 'I'],
  ['tch', 'ʧ'], ['dge', 'ʤ'], ['sch', 'sk'], ['air', 'ɛəR'], ['ear', 'ɪəR'], ['eer', 'ɪəR'], ['our', 'WəR'],
  ['ch', 'ʧ'], ['sh', 'ʃ'], ['th', 'θ'], ['ph', 'f'], ['wh', 'w'], ['ck', 'k'], ['ng', 'ŋ'], ['qu', 'kw'],
  ['ee', 'iː'], ['ea', 'iː'], ['oo', 'uː'], ['ou', 'W'], ['ow', 'W'], ['oa', 'Q'], ['ai', 'A'], ['ay', 'A'],
  ['ei', 'A'], ['ey', 'A'], ['oi', 'Y'], ['oy', 'Y'], ['au', 'ɔː'], ['aw', 'ɔː'], ['ew', 'juː'], ['ie', 'iː'], ['ue', 'uː'],
  ['ar', 'ɑːR'], ['or', 'ɔːR'], ['er', 'ɜːR'], ['ir', 'ɜːR'], ['ur', 'ɜːR'],
  ['a', 'a'], ['e', 'ɛ'], ['i', 'ɪ'], ['o', 'ɒ'], ['u', 'ʌ'],
  ['b', 'b'], ['d', 'd'], ['f', 'f'], ['h', 'h'], ['j', 'ʤ'], ['k', 'k'], ['l', 'l'], ['m', 'm'], ['n', 'n'], ['p', 'p'],
  ['r', 'ɹ'], ['s', 's'], ['t', 't'], ['v', 'v'], ['w', 'w'], ['x', 'ks'], ['z', 'z'],
];
const LONG: Record<string, string> = { a: 'A', e: 'iː', i: 'I', o: 'Q', u: 'juː', y: 'I' };
const isV = (c: string | undefined) => c !== undefined && 'aeiouy'.includes(c);

/** The spelling read by English rule, stressed on its first vowel: a last resort for names. */
export function spell(word: string, british: boolean): string {
  const w = word.toLowerCase().replace(/[^a-z]/g, '');
  let out = '';
  let i = 0;
  while (i < w.length) {
    const rest = w.slice(i);
    const c = w[i]!;
    // Silent letters and positions.
    if (i === 0 && (rest.startsWith('kn') || rest.startsWith('wr') || rest.startsWith('gn'))) { i += 1; continue; }
    if (c === 'e' && i === w.length - 1 && i > 1) { i += 1; continue; }
    if (c === w[i + 1] && !isV(c)) { i += 1; continue; }
    if (c === 'c') { out += 'eiy'.includes(w[i + 1] ?? '') ? 's' : 'k'; i += 1; continue; }
    if (c === 'g') { out += 'eiy'.includes(w[i + 1] ?? '') && i > 0 ? 'ʤ' : 'ɡ'; i += 1; continue; }
    if (c === 'y') {
      if (i === 0 || isV(w[i - 1])) out += 'j';
      else out += i === w.length - 1 ? (w.length <= 3 ? 'I' : 'i') : 'ɪ';
      i += 1;
      continue;
    }
    // A vowel, one consonant and a final e: the long vowel ("bake", "Hume").
    if (isV(c) && !isV(w[i + 1]) && w[i + 1] !== undefined && w[i + 2] === 'e' && i + 3 === w.length && LONG[c]) {
      out += LONG[c];
      i += 1;
      continue;
    }
    const rule = RULES.find(([g]) => rest.startsWith(g));
    if (!rule) { i += 1; continue; }
    let ps = rule[1];
    if (c === 's' && i > 0 && i === w.length - 1 && !'ptkf'.includes(w[i - 1]!)) ps = 'z';
    out += ps;
    i += rule[0].length;
  }
  // r: kept before a vowel in either accent, dropped elsewhere in British.
  out = out.replace(/R(?=[AIOQWYaiuæɑɒɔəɛɜɪʊʌ])/g, 'ɹ').replace(/R/g, british ? '' : 'ɹ');
  if (!british) out = out.replaceAll('ː', '').replaceAll('Q', 'O').replaceAll('ɒ', 'ɑ').replaceAll('a', 'æ').replaceAll('ɜɹ', 'ɜɹ');
  const first = [...out].findIndex((ch) => VOWELS.has(ch));
  return first < 0 ? out : out.slice(0, first) + PRIMARY + out.slice(first);
}

export { stressWeight };
