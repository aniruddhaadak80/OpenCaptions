/**
 * Rule-based caption clean-up (the no-model fallback for "Fix this caption") and the guards
 * that decide whether an LLM rewrite is trustworthy enough to offer.
 */

export type Script = 'latin' | 'bengali' | 'devanagari' | 'other'

/** Dominant writing system of a text (by letter count). */
export function dominantScript(text: string): Script {
  let latin = 0
  let beng = 0
  let deva = 0
  let other = 0
  for (const ch of text) {
    if (/\p{Script=Latin}/u.test(ch)) latin++
    else if (/\p{Script=Bengali}/u.test(ch)) beng++
    else if (/\p{Script=Devanagari}/u.test(ch)) deva++
    else if (/\p{L}/u.test(ch)) other++
  }
  const max = Math.max(latin, beng, deva, other)
  if (max === 0) return 'other'
  if (max === latin) return 'latin'
  if (max === beng) return 'bengali'
  if (max === deva) return 'devanagari'
  return 'other'
}

const FILLERS_EN = new Set(['um', 'umm', 'uh', 'uhh', 'erm', 'er', 'ah', 'hmm', 'mm'])
const FILLERS_BN = new Set(['উম', 'আ', 'এ্যা', 'অ্যা'])
const FILLERS_HI = new Set(['उम', 'अ', 'आं', 'हम्म'])

/** Lower-case ASR spellings -> proper English contractions / casing. */
const EN_FIXES: Record<string, string> = {
  i: 'I',
  im: "I'm",
  ive: "I've",
  dont: "don't",
  doesnt: "doesn't",
  didnt: "didn't",
  cant: "can't",
  wont: "won't",
  isnt: "isn't",
  arent: "aren't",
  wasnt: "wasn't",
  werent: "weren't",
  couldnt: "couldn't",
  shouldnt: "shouldn't",
  wouldnt: "wouldn't",
  havent: "haven't",
  hasnt: "hasn't",
  youre: "you're",
  youve: "you've",
  theyre: "they're",
  thats: "that's",
  whats: "what's",
  "i'm": "I'm",
  "i've": "I've",
  "i'll": "I'll",
  "i'd": "I'd",
}

function core(tok: string): { pre: string; body: string; post: string } {
  const m = tok.match(/^([^\p{L}\p{N}']*)(.*?)([^\p{L}\p{N}']*)$/u)
  return m ? { pre: m[1], body: m[2], post: m[3] } : { pre: '', body: tok, post: '' }
}

export interface RuleFixOptions {
  /** ISO 639-1 language of the caption (en / bn / hi get language-specific rules). */
  lang?: string
}

/**
 * Deterministic clean-up: drops fillers and stutters ("the the"), fixes English contractions
 * and "i", normalises spacing around punctuation (incl. the danda), capitalises the start and
 * ends the sentence with punctuation. Never changes the meaning of a sentence.
 */
export function ruleFixCaption(text: string, opts: RuleFixOptions = {}): string {
  const lang = (opts.lang ?? 'en').slice(0, 2)
  const fillers = lang === 'bn' ? FILLERS_BN : lang === 'hi' ? FILLERS_HI : FILLERS_EN
  const toks = text.normalize('NFC').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  const out: string[] = []
  for (const tok of toks) {
    const { pre, body, post } = core(tok)
    const lower = body.toLocaleLowerCase()
    if (!body && !pre && !post) continue
    if (fillers.has(lower)) {
      // Keep sentence punctuation the filler carried ("um." -> attach "." to the previous word).
      if (/[.?!।]/.test(post) && out.length) out[out.length - 1] = out[out.length - 1].replace(/[,;:]*$/, '') + post.replace(/^[,;:]+/, '')
      continue
    }
    // Stutter: same word twice in a row (keeps the second's punctuation).
    const prev = out[out.length - 1]
    if (prev && core(prev).body.toLocaleLowerCase() === lower && lower.length > 0 && !/[.?!।]$/.test(prev)) {
      out[out.length - 1] = pre + core(prev).body + post
      continue
    }
    let fixed = body
    if (lang === 'en' || dominantScript(body) === 'latin') {
      // "ill", "id" and "lets" are real words too, so they are deliberately not in EN_FIXES.
      const fix = EN_FIXES[lower.replace(/’/g, "'")]
      if (fix) fixed = fix
    }
    out.push(pre + fixed + post)
  }
  let s = out.join(' ')
  s = s
    .replace(/\s+([,.!?;:।॥])/g, '$1')
    .replace(/([,;:])(?=[^\s\d])/g, '$1 ')
    .replace(/([.!?])\1{1,}/g, '$1')
    .replace(/,{2,}/g, ',')
    .replace(/।(?=\S)/g, '। ')
    .replace(/\s{2,}/g, ' ')
    .trim()
  if (!s) return s
  // Capitalise the first letter (no-op for scripts without case).
  s = s.replace(/^([^\p{L}]*)(\p{L})/u, (_m, a: string, b: string) => a + b.toLocaleUpperCase())
  // ...and after sentence ends inside the caption.
  s = s.replace(/([.!?]\s+)(\p{Ll})/gu, (_m, a: string, b: string) => a + b.toLocaleUpperCase())
  if (!/[.!?…।॥"'”’)]$/.test(s)) {
    const script = dominantScript(s)
    if (script === 'latin') s += '.'
    else if (script === 'bengali' || script === 'devanagari') s += '।'
  }
  return s
}

function normTokens(s: string): string[] {
  return s
    .toLocaleLowerCase()
    .normalize('NFC')
    .split(/\s+/)
    .map((t) => t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').replace(/'/g, ''))
    .filter(Boolean)
}

/** Length of the longest common subsequence of two token lists. */
export function lcsLength(a: readonly string[], b: readonly string[]): number {
  if (!a.length || !b.length) return 0
  let prev = new Array<number>(b.length + 1).fill(0)
  for (let i = 1; i <= a.length; i++) {
    const cur = new Array<number>(b.length + 1).fill(0)
    for (let j = 1; j <= b.length; j++) cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1])
    prev = cur
  }
  return prev[b.length]
}

/** Token overlap 0..1 (LCS / longer length). */
export function tokenSimilarity(a: string, b: string): number {
  const x = normTokens(a)
  const y = normTokens(b)
  if (!x.length && !y.length) return 1
  return lcsLength(x, y) / Math.max(x.length, y.length)
}

/**
 * Accept an LLM rewrite of a caption only when it is clearly the same sentence: same script,
 * similar length, and most words kept. Small models sometimes answer the question in the
 * caption or translate it; both are rejected here.
 */
export function isFaithfulRewrite(original: string, rewrite: string): boolean {
  const o = original.trim()
  const r = rewrite.trim()
  if (!r || r.length > Math.max(40, o.length * 1.6) || r.length < o.length * 0.4) return false
  if (/[\n\r]/.test(r)) return false
  if (dominantScript(o) !== dominantScript(r)) return false
  const ot = normTokens(o)
  if (ot.length <= 2) return tokenSimilarity(o, r) >= 0.5
  return tokenSimilarity(o, r) >= 0.6
}
