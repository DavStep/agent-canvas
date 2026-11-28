// Numbers, money, times and symbols as words, before the lexicon reads them (g2p.ts). English
// only, in the way the local voices say them: "£12.50" is "twelve pounds fifty", "10:05" is
// "ten oh five", "1999" is "nineteen ninety-nine", "3rd" is "third".

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const SCALES = [[1e12, 'trillion'], [1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand']] as const;

function underHundred(n: number): string {
  if (n < 20) return ONES[n]!;
  const t = TENS[Math.floor(n / 10)]!;
  return n % 10 ? `${t}-${ONES[n % 10]}` : t;
}

function underThousand(n: number, british: boolean): string {
  const h = Math.floor(n / 100);
  const rest = n % 100;
  if (!h) return underHundred(rest);
  const head = `${ONES[h]} hundred`;
  return rest ? `${head}${british ? ' and' : ''} ${underHundred(rest)}` : head;
}

/** A whole number in words: 1204 is "one thousand two hundred and four" (British) or without
    the "and" (American). Past the trillions it is read digit by digit. */
export function cardinal(n: number, british = true): string {
  if (!Number.isFinite(n)) return '';
  if (n < 0) return `minus ${cardinal(-n, british)}`;
  n = Math.floor(n);
  if (n >= 1e15) return digits(String(n));
  if (n < 1000) return underThousand(n, british);
  const parts: string[] = [];
  let rest = n;
  for (const [size, name] of SCALES) {
    if (rest >= size) {
      parts.push(`${underThousand(Math.floor(rest / size), british)} ${name}`);
      rest %= size;
    }
  }
  if (rest) parts.push(rest < 100 && british ? `and ${underHundred(rest)}` : underThousand(rest, british));
  return parts.join(' ');
}

const ORDINAL_WORDS: Record<string, string> = {
  one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth',
};

/** 21 is "twenty-first". */
export function ordinal(n: number, british = true): string {
  const words = cardinal(n, british);
  const m = /([a-z]+)$/.exec(words);
  if (!m) return words;
  const last = m[1]!;
  const head = words.slice(0, words.length - last.length);
  if (ORDINAL_WORDS[last]) return head + ORDINAL_WORDS[last];
  if (last.endsWith('y')) return `${head}${last.slice(0, -1)}ieth`;
  return `${head}${last}th`;
}

/** 1999 is "nineteen ninety-nine", 2005 "two thousand and five", 2026 "twenty twenty-six",
    1900 "nineteen hundred". */
export function year(n: number, british = true): string {
  if (n >= 2000 && n < 2010) return cardinal(n, british);
  const hi = Math.floor(n / 100);
  const lo = n % 100;
  if (lo === 0) return `${underHundred(hi)} hundred`;
  return `${underHundred(hi)} ${lo < 10 ? `oh ${ONES[lo]}` : underHundred(lo)}`;
}

/** "0451" is "zero four five one". */
export function digits(s: string): string {
  return [...s].filter((c) => c >= '0' && c <= '9').map((c) => ONES[Number(c)]).join(' ');
}

const CURRENCIES: Record<string, [string, string, string, string]> = {
  // unit, units, cent, cents
  '$': ['dollar', 'dollars', 'cent', 'cents'],
  '£': ['pound', 'pounds', 'penny', 'pence'],
  '€': ['euro', 'euros', 'cent', 'cents'],
};

const plural = (words: string): string => (words.endsWith('y') ? `${words.slice(0, -1)}ies` : `${words}s`);

/** Rewrites numbers and symbols in `text` as words. */
export function numbersToWords(text: string, british = true): string {
  const int = (s: string) => Number(s.replace(/,/g, ''));
  return text
    // Money: "$3", "£12.50", "€1,200".
    .replace(/([$£€])\s?(\d[\d,]*)(?:\.(\d{1,2}))?(?!\d|\.\d)/g, (_m, sym: string, whole: string, frac: string | undefined) => {
      const [unit, units, cent, cents] = CURRENCIES[sym]!;
      const w = int(whole);
      const c = frac ? Number(frac.padEnd(2, '0')) : 0;
      const main = `${cardinal(w, british)} ${w === 1 ? unit : units}`;
      if (!c) return main;
      if (sym === '£') return `${main} ${cardinal(c, british)}`;
      return `${main} and ${cardinal(c, british)} ${c === 1 ? cent : cents}`;
    })
    // Percentages.
    .replace(/(\d+(?:\.\d+)?)\s?%/g, (_m, n: string) => `${decimal(n, british)} percent`)
    // Clock times: "10:30", "9:05", "14:00".
    .replace(/\b(\d{1,2}):(\d{2})\b/g, (_m, h: string, mm: string) => {
      const m = Number(mm);
      const hour = cardinal(Number(h), british);
      return m === 0 ? `${hour} o'clock` : `${hour} ${m < 10 ? `oh ${ONES[m]}` : underHundred(m)}`;
    })
    // Ordinals: "1st", "22nd", "3rd", "4th".
    .replace(/\b(\d[\d,]*)(st|nd|rd|th)\b/gi, (_m, n: string) => ordinal(int(n), british))
    // Decades and plurals: "1990s", "the 80s".
    .replace(/\b(\d{2,4})'?s\b/g, (_m, n: string) => plural(n.length === 4 ? year(Number(n), british) : cardinal(Number(n), british)))
    // Version-like and dotted runs: "0.2.13" is "zero point two point thirteen".
    .replace(/\b\d+(?:\.\d+){2,}\b/g, (m) => m.split('.').map((p) => cardinal(Number(p), british)).join(' point '))
    // Decimals.
    .replace(/(^|[^\d.])(-?\d[\d,]*\.\d+)(?!\d|\.\d)/g, (_m, pre: string, n: string) => `${pre}${decimal(n, british)}`)
    // Years: a lone four-digit number from 1100 to 2099 that is not a count with a comma.
    .replace(/(^|[^\d,.])(1[1-9]\d\d|20\d\d)(?!\d|[,.]\d)/g, (_m, pre: string, n: string) => `${pre}${year(Number(n), british)}`)
    // Numbers with a leading zero are read digit by digit ("007"); other whole numbers as amounts.
    .replace(/(^|[^\d.])(0\d+)(?!\d|[,.]\d)/g, (_m, pre: string, n: string) => `${pre}${digits(n)}`)
    .replace(/(^|[^\d.\w])-(\d)/g, '$1minus $2')
    .replace(/\d[\d,]*/g, (n) => cardinal(int(n), british))
    // Symbols the voices read.
    .replace(/\s*&\s*/g, ' and ')
    .replace(/\s\+\s/g, ' plus ')
    .replace(/(\w)\s*@\s*(\w)/g, '$1 at $2')
    .replace(/\s=\s/g, ' equals ')
    .replace(/#(\w)/g, 'number $1');
}

function decimal(n: string, british: boolean): string {
  const [whole, frac] = n.replace(/,/g, '').split('.');
  const neg = whole!.startsWith('-');
  const head = cardinal(Math.abs(Number(whole)), british);
  return `${neg ? 'minus ' : ''}${head}${frac ? ` point ${digits(frac)}` : ''}`;
}
