// What a canvas agent thread is called in its panel's header and thread menu: "New thread" until
// its first message names it, and then that message as a short command with the politeness taken
// off ("Can you show me the bills in draft" is "Show bills in draft").
//
// Adapted from voicestage by snek-git, used with permission (web/js/voiceTitle.js). See NOTICE.

export const NEW_THREAD = 'New thread';

// Longer phrases first, so "i would like to" goes whole and not as "i" plus a rest.
const LEAD_INS = ["i would like to", "i'd like to", 'i want to', 'i need to', 'can you', 'could you', 'would you', 'will you', 'can we', 'could we',
  'can i', 'could i', "let's", 'please', 'hello', 'okay', 'yeah', 'just', 'hey', 'hi', 'ok', 'so', 'um', 'uh', 'mm'];
const VERBS_TAKING_ME = ['show', 'give', 'get', 'find', 'tell', 'bring'];
const ARTICLES = ['the', 'a', 'an', 'my', 'our'];
const WORDS_AT_LEAST = 2;
const LENGTH_AT_MOST = 60;

const withoutLeadIns = (text: string): string => {
  const lead = LEAD_INS.find((phrase) => text === phrase || text.startsWith(`${phrase} `));
  return lead === undefined ? text : withoutLeadIns(text.slice(lead.length).trimStart());
};

/** The title a request makes, or '' while it says too little (voicestage's voiceTitle). */
export function requestTitle(said: string): string {
  const plain = said.toLowerCase().replace(/[.?!,;:]+/g, ' ').replace(/\s+/g, ' ').trim();
  const words = withoutLeadIns(plain).replace(/ please$/, '').split(' ').filter(Boolean);
  if (words.length > 1 && VERBS_TAKING_ME.includes(words[0]!)) {
    if (words[1] === 'me' || words[1] === 'us') words.splice(1, 1);
    if (words[1] !== undefined && ARTICLES.includes(words[1])) words.splice(1, 1);
  }
  if (words.length < WORDS_AT_LEAST) return '';
  let title = '';
  for (const word of words) {
    if (title && title.length + 1 + word.length > LENGTH_AT_MOST) return `${title}…`;
    title = title ? `${title} ${word}` : word[0]!.toUpperCase() + word.slice(1);
  }
  return title;
}

/** A thread's title from its name or first message: the request's title, else the text itself cut
    short, else "New thread". */
export function threadTitle(text: string | null | undefined): string {
  const said = (text ?? '').split('\n')[0]!.trim();
  if (said === '') return NEW_THREAD;
  const made = requestTitle(said);
  if (made !== '') return made;
  return said.length > LENGTH_AT_MOST ? `${said.slice(0, LENGTH_AT_MOST - 1)}…` : said;
}
