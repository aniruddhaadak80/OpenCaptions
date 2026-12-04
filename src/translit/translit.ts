/**
 * Rule-based native → Roman transliteration for Bengali and Devanagari (Hindi), tuned for the
 * spellings people actually type on social media ("kemon acho", "kya scene hai") rather than
 * a scholarly scheme like ISO 15919. Pure and synchronous, so the preview, the export and the
 * subtitle files all read the same text.
 *
 * How it works, per word:
 *  1. Parse the word into aksharas (consonant cluster + vowel sign / independent vowel).
 *  2. Decide which inherent vowels are silent (schwa deletion): the last one, and medial ones
 *     in a V C _ C V context, scanning right to left. Bengali keeps a few final "o" sounds
 *     (future -bo, past -lo / -to).
 *  3. Spell each akshara with per-script tables plus a handful of cluster rules (ya-phala,
 *     ba-phala, ksha, jña, cch) and Hindi long-vowel doubling in short closed words (kaam, aap).
 *  4. A built-in list of very common words (src/script/common.ts) wins over the rules.
 */
import { COMMON_BN, COMMON_HI, ROMAN_HI_NORMALIZE } from './common'

export type IndicScript = 'bn' | 'hi'

const BENG = 0x0980
const DEVA = 0x0900

/** Which Indic script a code point belongs to, or null. */
function scriptOf(cp: number): IndicScript | null {
  if (cp >= 0x0980 && cp <= 0x09ff) return 'bn'
  if (cp >= 0x0900 && cp <= 0x097f) return 'hi'
  return null
}

/** True when the text contains any Bengali or Devanagari letter. */
export function hasIndic(text: string): boolean {
  for (const ch of text) if (scriptOf(ch.codePointAt(0)!)) return true
  return false
}

/** The dominant Indic script of a piece of text (by letter count), or null. */
export function detectScript(text: string): IndicScript | null {
  let bn = 0
  let hi = 0
  for (const ch of text) {
    const s = scriptOf(ch.codePointAt(0)!)
    if (s === 'bn') bn++
    else if (s === 'hi') hi++
  }
  if (!bn && !hi) return null
  return bn >= hi ? 'bn' : 'hi'
}

// ── tables (offsets inside the Unicode block; Bengali and Devanagari share the ISCII layout) ──

const CONS_HI: Record<number, string> = {
  0x15: 'k', 0x16: 'kh', 0x17: 'g', 0x18: 'gh', 0x19: 'n', 0x1a: 'ch', 0x1b: 'ch', 0x1c: 'j', 0x1d: 'jh', 0x1e: 'n',
  0x1f: 't', 0x20: 'th', 0x21: 'd', 0x22: 'dh', 0x23: 'n', 0x24: 't', 0x25: 'th', 0x26: 'd', 0x27: 'dh', 0x28: 'n',
  0x29: 'n', 0x2a: 'p', 0x2b: 'ph', 0x2c: 'b', 0x2d: 'bh', 0x2e: 'm', 0x2f: 'y', 0x30: 'r', 0x31: 'r', 0x32: 'l',
  0x33: 'l', 0x34: 'l', 0x35: 'v', 0x36: 'sh', 0x37: 'sh', 0x38: 's', 0x39: 'h',
}
// ड़ / ढ़ are written d / dh by most Hinglish typists (thoda, padhai, ladka).
const NUKTA_HI: Record<number, string> = { 0x15: 'q', 0x16: 'kh', 0x17: 'gh', 0x1c: 'z', 0x21: 'd', 0x22: 'dh', 0x2b: 'f', 0x2f: 'y' }

const CONS_BN: Record<number, string> = {
  0x15: 'k', 0x16: 'kh', 0x17: 'g', 0x18: 'gh', 0x19: 'ng', 0x1a: 'ch', 0x1b: 'ch', 0x1c: 'j', 0x1d: 'jh', 0x1e: 'n',
  0x1f: 't', 0x20: 'th', 0x21: 'd', 0x22: 'dh', 0x23: 'n', 0x24: 't', 0x25: 'th', 0x26: 'd', 0x27: 'dh', 0x28: 'n',
  0x2a: 'p', 0x2b: 'ph', 0x2c: 'b', 0x2d: 'bh', 0x2e: 'm', 0x2f: 'j', 0x30: 'r', 0x32: 'l', 0x36: 'sh', 0x37: 'sh',
  0x38: 's', 0x39: 'h', 0x70: 'r', 0x71: 'w',
}
const NUKTA_BN: Record<number, string> = { 0x21: 'r', 0x22: 'rh', 0x2f: 'y' }

/** Independent vowel offset → vowel-sign offset (so both are handled alike). */
const INDEP_TO_SIGN: Record<number, number> = {
  0x05: 0, 0x06: 0x3e, 0x07: 0x3f, 0x08: 0x40, 0x09: 0x41, 0x0a: 0x42, 0x0b: 0x43, 0x0c: 0x62, 0x0d: 0x45, 0x0e: 0x46,
  0x0f: 0x47, 0x10: 0x48, 0x11: 0x49, 0x12: 0x4a, 0x13: 0x4b, 0x14: 0x4c, 0x60: 0x44, 0x72: 0x45,
}

const VOWEL_HI: Record<number, string> = {
  0: 'a', 0x3e: 'a', 0x3f: 'i', 0x40: 'i', 0x41: 'u', 0x42: 'u', 0x43: 'ri', 0x44: 'ri', 0x45: 'e', 0x46: 'e', 0x47: 'e',
  0x48: 'ai', 0x49: 'o', 0x4a: 'o', 0x4b: 'o', 0x4c: 'au', 0x62: 'li',
}
const VOWEL_BN: Record<number, string> = {
  0: 'o', 0x3e: 'a', 0x3f: 'i', 0x40: 'i', 0x41: 'u', 0x42: 'u', 0x43: 'ri', 0x44: 'ri', 0x47: 'e', 0x48: 'oi',
  0x4b: 'o', 0x4c: 'ou', 0x62: 'li', 0x57: 'ou',
}
/** Long vowels that Hindi doubles in short closed words (kaam, theek, doodh). */
const LONG: Record<number, string> = { 0x3e: 'aa', 0x40: 'ee', 0x42: 'oo' }

const VIRAMA = 0x4d
const NUKTA = 0x3c
const CANDRABINDU = 0x01
const ANUSVARA = 0x02
const VISARGA = 0x03
const AVAGRAHA = 0x3d
const KHANDA_TA = 0x4e // Bengali ৎ

const DIGITS = /[\u0966-\u096f\u09e6-\u09ef]/g
const PUNCT_MAP: Record<string, string> = { '\u0964': '.', '\u0965': '.', '\u09f7': '.' }

interface Cons {
  off: number
  nukta: boolean
}

interface Akshara {
  /** Consonant cluster (empty for an independent vowel). */
  cons: Cons[]
  /** Vowel-sign offset; 0 = inherent vowel; -1 = none (virama / khanda ta). */
  vowel: number
  /** Independent vowel letter (no consonant). */
  independent: boolean
  nasal: 'candra' | 'anusvara' | null
  visarga: boolean
  /** Inherent vowel kept after schwa deletion. */
  keep: boolean
}

type Piece = { kind: 'ak'; ak: Akshara } | { kind: 'raw'; text: string }

function parse(word: string, base: number): Piece[] {
  const out: Piece[] = []
  let cur: Akshara | null = null
  // A consonant followed by virama joins the next consonant into one cluster.
  let joining = false
  const flush = () => {
    if (cur) out.push({ kind: 'ak', ak: cur })
    cur = null
    joining = false
  }
  for (const ch of word) {
    const cp = ch.codePointAt(0)!
    if (cp === 0x200c || cp === 0x200d) continue // ZWNJ / ZWJ only shape the glyphs
    if (cp < base || cp > base + 0x7f) {
      flush()
      out.push({ kind: 'raw', text: ch })
      continue
    }
    const off = cp - base
    const isCons = (base === BENG ? CONS_BN : CONS_HI)[off] !== undefined
    if (isCons) {
      if (cur && joining) {
        cur.cons.push({ off, nukta: false })
        cur.vowel = 0
        joining = false
      } else {
        flush()
        cur = { cons: [{ off, nukta: false }], vowel: 0, independent: false, nasal: null, visarga: false, keep: true }
      }
      continue
    }
    if (off === NUKTA) {
      if (cur && cur.cons.length) cur.cons[cur.cons.length - 1].nukta = true
      continue
    }
    if (off === VIRAMA) {
      if (cur && cur.cons.length) {
        cur.vowel = -1
        joining = true
      }
      continue
    }
    if (base === BENG && off === KHANDA_TA) {
      flush()
      out.push({ kind: 'ak', ak: { cons: [{ off: 0x24, nukta: false }], vowel: -1, independent: false, nasal: null, visarga: false, keep: false } })
      continue
    }
    if (INDEP_TO_SIGN[off] !== undefined) {
      flush()
      cur = { cons: [], vowel: INDEP_TO_SIGN[off], independent: true, nasal: null, visarga: false, keep: true }
      continue
    }
    if ((base === BENG ? VOWEL_BN : VOWEL_HI)[off] !== undefined || off === 0x57) {
      if (cur && cur.cons.length && !cur.independent) {
        cur.vowel = off === 0x57 ? 0x4c : off
        joining = false
      } else {
        // A stray vowel sign: treat as an independent vowel.
        flush()
        cur = { cons: [], vowel: off, independent: true, nasal: null, visarga: false, keep: true }
      }
      continue
    }
    if (off === CANDRABINDU || off === ANUSVARA) {
      if (cur) cur.nasal = off === ANUSVARA ? 'anusvara' : 'candra'
      else out.push({ kind: 'raw', text: base === BENG ? 'ng' : 'n' })
      continue
    }
    if (off === VISARGA) {
      if (cur) cur.visarga = true
      continue
    }
    if (off === AVAGRAHA) continue
    flush()
    out.push({ kind: 'raw', text: ch })
  }
  flush()
  return out
}

function consRoman(c: Cons, lang: IndicScript): string {
  if (c.nukta) {
    const n = (lang === 'bn' ? NUKTA_BN : NUKTA_HI)[c.off]
    if (n) return n
  }
  return (lang === 'bn' ? CONS_BN : CONS_HI)[c.off] ?? ''
}

/** Has a pronounced vowel (sign, independent, or a kept inherent one). */
function voiced(a: Akshara): boolean {
  if (a.vowel === -1) return false
  if (a.vowel === 0 && !a.independent) return a.keep
  return true
}

/** Inherent vowels that are silent. Mutates `keep`. */
function deleteSchwas(aks: Akshara[], lang: IndicScript): void {
  const n = aks.length
  if (!n) return
  const last = aks[n - 1]
  const lastCons = last.cons[last.cons.length - 1]
  if (n > 1 && !last.independent && last.vowel === 0 && !last.nasal && !last.visarga) {
    const conjunct = last.cons.length > 1
    if (lang === 'bn') {
      // Bengali keeps "o" after a final conjunct (jonno, bondho) and on common verb endings:
      // future -bo (korbo, jabo), past -lo / -to (gelo, chilo, korto).
      const prev = aks[n - 2]
      const pv = prev.vowel
      const prev2 = aks[n - 3]
      // C C-o: the consonant before the ending loses its own vowel (kor-bo, bol-lo, kor-to).
      const clusterBefore = !!prev2 && !prev.independent && pv === 0 && prev.cons.length === 1 && voiced(prev2) && !prev2.nasal && !prev2.visarga
      const off = lastCons.off
      const afterVowel = off === 0x2c ? pv === 0x3e || pv === 0x47 : pv === 0x3f || pv === 0x47
      const verbEnd = !conjunct && [0x2c, 0x32, 0x24].includes(off) && !lastCons.nukta && (clusterBefore || afterVowel)
      last.keep = conjunct || verbEnd
    } else {
      // Hindi keeps "a" after a final conjunct ending in r / y / v (mitra, kavya), and in -shn (krishna).
      const tail = lastCons.off
      const prevOff = last.cons[last.cons.length - 2]?.off
      last.keep = conjunct && (tail === 0x30 || tail === 0x2f || tail === 0x35 || (tail === 0x23 && prevOff === 0x37) || (tail === 0x28 && prevOff === 0x36))
    }
  }
  // Medial: V C [a] C V → delete, right to left. Never the first akshara.
  for (let i = n - 2; i >= 1; i--) {
    const a = aks[i]
    if (a.independent || a.vowel !== 0 || a.nasal || a.visarga || a.cons.length !== 1) continue
    const prev = aks[i - 1]
    const next = aks[i + 1]
    const prevOpen = voiced(prev) && !prev.nasal && !prev.visarga
    const nextCV = !next.independent && next.cons.length === 1 && voiced(next)
    if (prevOpen && nextCV) a.keep = false
  }
}

/** Geminate the last consonant spelling: n → nn, dh → ddh, sh → ssh. */
function doubleLast(out: string, last: string): string {
  if (!last || !out.endsWith(last)) return out + out.slice(-1)
  return out.slice(0, out.length - last.length) + last[0] + last
}

const LABIAL = new Set(['p', 'ph', 'b', 'bh', 'm'])

function spellCluster(ak: Akshara, idx: number, lang: IndicScript, wordInitial: boolean): string {
  const cs = ak.cons
  let out = ''
  let lastRoman = ''
  for (let k = 0; k < cs.length; k++) {
    const c = cs[k]
    const r = consRoman(c, lang)
    if (k > 0) lastRoman = consRoman(cs[k - 1], lang)
    const next = cs[k + 1]
    const prev = cs[k - 1]
    // ksha / jña
    if (c.off === 0x15 && !c.nukta && next?.off === 0x37 && !next.nukta) {
      out += lang === 'bn' ? (idx === 0 && k === 0 ? 'kh' : 'kkh') : 'ksh'
      k++
      continue
    }
    if (c.off === 0x1c && !c.nukta && next?.off === 0x1e) {
      out += 'gy'
      k++
      continue
    }
    if (k > 0 && lang === 'bn' && !c.nukta) {
      // ya-phala: doubles the consonant (jonno), "y" at the start of a word (byasto), "j" after r (karjo).
      if (c.off === 0x2f) {
        if (prev.off === 0x30) out += 'j'
        else if (idx === 0) out += 'y'
        else out = doubleLast(out, lastRoman)
        continue
      }
      // ba-phala: silent at the start (shadhin), doubles inside (bishsho).
      if (c.off === 0x2c && prev.off !== 0x2c && prev.off !== 0x2e) {
        if (idx !== 0) out = doubleLast(out, lastRoman)
        continue
      }
    }
    // cch / cc: avoid "chch".
    if (r === 'ch' && next && consRoman(next, lang).startsWith('ch')) {
      out += 'c'
      continue
    }
    // Hindi व: "w" at the start before a / aa / o (wala, wo, waqt), "v" elsewhere (vichar, devta).
    if (lang === 'hi' && c.off === 0x35 && wordInitial && k === 0 && cs.length === 1 && [0, 0x3e, 0x4b, 0x4c, 0x49].includes(ak.vowel)) {
      out += 'w'
      continue
    }
    out += r
  }
  return out
}

function nasalRoman(ak: Akshara, lang: IndicScript, nextInitial: string, isLast: boolean): string {
  if (!ak.nasal) return ''
  if (lang === 'bn') {
    if (ak.nasal === 'anusvara') return 'ng'
    return isLast ? '' : 'n'
  }
  if (ak.nasal === 'anusvara' && LABIAL.has(nextInitial)) return 'm'
  return 'n'
}

/** Transliterate one run of a single Indic script (no spaces). */
function romanizeRun(run: string, lang: IndicScript): string {
  const pieces = parse(run, lang === 'bn' ? BENG : DEVA)
  const aks = pieces.filter((p): p is { kind: 'ak'; ak: Akshara } => p.kind === 'ak').map((p) => p.ak)
  deleteSchwas(aks, lang)
  const nuclei = aks.filter(voiced).length
  const lastAk = aks[aks.length - 1]
  const closed = !!lastAk && !voiced(lastAk)
  let out = ''
  let akIndex = 0
  for (let pi = 0; pi < pieces.length; pi++) {
    const p = pieces[pi]
    if (p.kind === 'raw') {
      out += PUNCT_MAP[p.text] ?? p.text
      continue
    }
    const ak = p.ak
    const i = akIndex++
    const isLast = i === aks.length - 1
    if (ak.cons.length) out += spellCluster(ak, i, lang, i === 0)
    let v = ''
    if (voiced(ak)) {
      const table = lang === 'bn' ? VOWEL_BN : VOWEL_HI
      v = table[ak.vowel] ?? table[0]
      if (lang === 'hi') {
        // Short closed words double their long vowel: kaam, aap, theek, doodh, haan, hoon.
        if (nuclei === 1 && LONG[ak.vowel] && (closed || (isLast && ak.nasal) || (ak.independent && aks.length === 1))) v = LONG[ak.vowel]
        // Glide between vowels: gaye, liye, gayi.
        const prevAk = aks[i - 1]
        if (ak.independent && prevAk && voiced(prevAk) && !prevAk.nasal) {
          if (ak.vowel === 0x47) v = 'ye'
          else if ((ak.vowel === 0x40 || ak.vowel === 0x3f) && prevAk.vowel === 0 && !prevAk.independent) v = 'yi'
        }
      }
    }
    out += v
    const nextAk = aks[i + 1]
    const nextInitial = nextAk?.cons.length ? consRoman(nextAk.cons[0], lang) : ''
    out += nasalRoman(ak, lang, nextInitial, isLast)
    if (ak.visarga) out += 'h'
  }
  return out
}

/** Split a token into leading punctuation, core, trailing punctuation. */
export function splitPunct(token: string): [string, string, string] {
  const m = /^([\p{P}\p{S}\u0964\u0965]*)(.*?)([\p{P}\p{S}\u0964\u0965]*)$/su.exec(token)
  if (!m) return ['', token, '']
  return [m[1], m[2], m[3]]
}

function mapPunct(s: string): string {
  return s.replace(/[\u0964\u0965\u09f7]/g, (c) => PUNCT_MAP[c] ?? c)
}

function mapDigits(s: string): string {
  return s.replace(DIGITS, (d) => {
    const cp = d.codePointAt(0)!
    return String(cp >= 0x09e6 ? cp - 0x09e6 : cp - 0x0966)
  })
}

/** Rule-based transliteration of one word core (no dictionaries). Exposed for tests. */
export function romanizeRules(word: string): string {
  // ZWJ / ZWNJ only steer glyph shaping; they have no sound.
  const nfc = mapDigits(word.normalize('NFC')).replace(/[\u200c\u200d]/g, '')
  // Split into runs of the same script so mixed tokens ("ফোনটা" / "OKहै") still work.
  let out = ''
  let run = ''
  let runLang: IndicScript | null = null
  const flushRun = () => {
    if (run) out += runLang ? romanizeRun(run, runLang) : run
    run = ''
  }
  for (const ch of nfc) {
    const s = scriptOf(ch.codePointAt(0)!)
    const lang: IndicScript | null = s ?? (ch === '\u0964' || ch === '\u0965' ? runLang : null)
    if (lang !== runLang) {
      flushRun()
      runLang = lang
    }
    run += ch
  }
  flushRun()
  return out
}

export interface RomanizeOptions {
  /** User spelling dictionary: native or Roman word (lower-case) → preferred spelling. */
  userDict?: Readonly<Record<string, string>>
  /** Model transliterations (IndicXlit) for native words, used before the rules. */
  model?: Readonly<Record<string, string>>
  /** Transcript language; Hindi Roman output from the Hinglish model gets casual spellings. */
  language?: string | null
}

/** Dictionary key for a word core: NFC, lower-case for Latin. */
export function dictKey(core: string): string {
  return core.normalize('NFC').toLowerCase()
}

function matchCase(src: string, out: string): string {
  if (!src || !/^\p{Lu}/u.test(src)) return out
  if (src.length > 1 && src === src.toUpperCase() && /\p{L}{2}/u.test(src)) return out.toUpperCase()
  return out.charAt(0).toUpperCase() + out.slice(1)
}

/**
 * One caption token → Roman script. Punctuation around the word is kept; Latin words pass
 * through (with the user dictionary and, for Hindi, casual Hinglish spellings applied).
 */
export function romanizeWord(token: string, opts: RomanizeOptions = {}): string {
  const [lead, core, trail] = splitPunct(token)
  if (!core) return mapPunct(token)
  const key = dictKey(core)
  const user = opts.userDict
  if (user && Object.hasOwn(user, key)) return mapPunct(lead) + user[key] + mapPunct(trail)
  let out: string
  const script = detectScript(core)
  if (!script) {
    const lang = (opts.language ?? '').split('-')[0]
    const norm = lang === 'hi' && Object.hasOwn(ROMAN_HI_NORMALIZE, key) ? ROMAN_HI_NORMALIZE[key] : null
    out = norm ? matchCase(core, norm) : core
  } else {
    const common = script === 'bn' ? COMMON_BN : COMMON_HI
    if (Object.hasOwn(common, key)) out = common[key]
    else if (opts.model && Object.hasOwn(opts.model, key) && opts.model[key]) out = opts.model[key]
    else out = romanizeRules(core)
  }
  const outKey = out.toLowerCase()
  if (user && outKey !== key && Object.hasOwn(user, outKey)) out = user[outKey]
  return mapPunct(lead) + out + mapPunct(trail)
}

/** Transliterate free text (a sentence) word by word, keeping whitespace. */
export function romanizeText(text: string, opts: RomanizeOptions = {}): string {
  return text
    .split(/(\s+)/)
    .map((t) => (t && !/^\s+$/.test(t) ? romanizeWord(t, opts) : t))
    .join('')
}

/** Native-script word cores in the given texts that the rules (not dictionaries) would handle. */
export function nativeWordsNeedingModel(texts: readonly string[], userDict: Readonly<Record<string, string>> = {}): { word: string; lang: IndicScript }[] {
  const seen = new Set<string>()
  const out: { word: string; lang: IndicScript }[] = []
  for (const text of texts) {
    for (const tok of text.split(/\s+/)) {
      const core = dictKey(splitPunct(tok)[1])
      if (!core || seen.has(core)) continue
      seen.add(core)
      const lang = detectScript(core)
      if (!lang) continue
      // Mixed-script or digit-bearing tokens stay with the rules.
      if (/[\p{Script=Latin}\d]/u.test(core)) continue
      const common = lang === 'bn' ? COMMON_BN : COMMON_HI
      if (Object.hasOwn(common, core) || Object.hasOwn(userDict, core)) continue
      out.push({ word: core, lang })
    }
  }
  return out
}

/**
 * Share of words in the text that are Latin script while the rest is Indic: a hint that the
 * speech is code-switched (Hinglish / Banglish) and reads better in one script.
 */
export function codeSwitchStats(texts: readonly string[]): { indic: number; latin: number; script: IndicScript | null } {
  let indic = 0
  let latin = 0
  let bn = 0
  let hi = 0
  for (const t of texts) {
    const s = detectScript(t)
    if (s) {
      indic++
      if (s === 'bn') bn++
      else hi++
    } else if (/\p{Script=Latin}/u.test(t)) latin++
  }
  return { indic, latin, script: indic ? (bn >= hi ? 'bn' : 'hi') : null }
}
