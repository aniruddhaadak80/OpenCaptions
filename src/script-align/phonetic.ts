/**
 * Script-agnostic token keys for aligning a pasted script to Whisper words.
 *
 * - `normalizeToken`: Unicode NFKC, lower case, no zero-width joiners, no punctuation/symbols.
 * - `phoneticKey`: a coarse consonant skeleton shared by Latin, Devanagari, Bengali and the other
 *   Brahmic blocks (they share the ISCII layout), so "কথা", "कथा" and "katha" all key to "KT".
 *   Vowels and vowel signs are dropped (Whisper's most common Bengali/Hindi slips are matras),
 *   aspiration is folded (kh → K), and sibilants / b-v / j-y are merged.
 */

const ZERO_WIDTH = /[\u200B-\u200D\u2060\uFEFF\u00AD]/g
const PUNCT = /[\p{P}\p{S}]/gu

export function normalizeToken(s: string): string {
  return s.normalize('NFKC').replace(ZERO_WIDTH, '').toLowerCase().replace(PUNCT, '')
}

// Devanagari-layout offsets (0x00..0x7F inside a Brahmic block) → coarse class.
const BRAHMIC: Record<number, string> = {}
const put = (from: number, to: number, cls: string) => {
  for (let o = from; o <= to; o++) BRAHMIC[o] = cls
}
put(0x15, 0x16, 'K') // ka kha
put(0x17, 0x18, 'G') // ga gha
BRAHMIC[0x19] = 'N' // nga
put(0x1a, 0x1b, 'C') // ca cha
put(0x1c, 0x1d, 'J') // ja jha
BRAHMIC[0x1e] = 'N' // nya
put(0x1f, 0x20, 'T') // tta ttha
put(0x21, 0x22, 'D') // dda ddha
BRAHMIC[0x23] = 'N' // nna
put(0x24, 0x25, 'T') // ta tha
put(0x26, 0x27, 'D') // da dha
put(0x28, 0x29, 'N') // na nnna
put(0x2a, 0x2b, 'P') // pa pha
put(0x2c, 0x2d, 'B') // ba bha
BRAHMIC[0x2e] = 'M' // ma
BRAHMIC[0x2f] = 'J' // ya (Bengali য is "j")
put(0x30, 0x31, 'R') // ra rra
put(0x32, 0x34, 'L') // la lla llla
BRAHMIC[0x35] = 'B' // va (Bengali has no v)
put(0x36, 0x38, 'S') // sha ssa sa
BRAHMIC[0x39] = 'H' // ha
BRAHMIC[0x03] = 'H' // visarga
BRAHMIC[0x58] = 'K' // qa
BRAHMIC[0x59] = 'K' // khha
BRAHMIC[0x5a] = 'G' // ghha
BRAHMIC[0x5b] = 'J' // za
put(0x5c, 0x5d, 'R') // dddha rha (Bengali ড় ঢ় sit here too)
BRAHMIC[0x5e] = 'P' // fa
BRAHMIC[0x5f] = 'J' // yya (Bengali য়)
BRAHMIC[0x70] = 'B' // Bengali ৰ / ৱ live at 0xF0/0xF1
BRAHMIC[0x71] = 'B'
BRAHMIC[0x4e] = 'T' // Bengali khanda ta ৎ (U+09CE)
// Independent vowels: only count at the start of a word.
const BRAHMIC_VOWEL = (o: number) => (o >= 0x04 && o <= 0x14) || o === 0x60 || o === 0x61 || (o >= 0x72 && o <= 0x77)

const LATIN_DIGRAPHS: [RegExp, string][] = [
  [/chh/g, 'C'],
  [/ch/g, 'C'],
  [/sh/g, 'S'],
  [/kh/g, 'K'],
  [/gh/g, 'G'],
  [/jh/g, 'J'],
  [/th/g, 'T'],
  [/dh/g, 'D'],
  [/ph/g, 'P'],
  [/bh/g, 'B'],
  [/ck/g, 'K'],
  [/qu/g, 'K'],
]
const LATIN: Record<string, string> = {
  b: 'B', c: 'K', d: 'D', f: 'P', g: 'G', h: 'H', j: 'J', k: 'K', l: 'L', m: 'M', n: 'N', p: 'P', q: 'K',
  r: 'R', s: 'S', t: 'T', v: 'B', w: 'B', x: 'KS', z: 'J',
}
const LATIN_VOWELS = new Set(['a', 'e', 'i', 'o', 'u', 'y'])

/** Coarse phonetic consonant skeleton (see module comment). Empty for vowel-only words. */
export function phoneticKey(s: string): string {
  const n = normalizeToken(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  let latin = n
  for (const [re, cls] of LATIN_DIGRAPHS) latin = latin.replace(re, cls)
  let out = ''
  let first = true
  for (const ch of latin) {
    const cp = ch.codePointAt(0)!
    let cls = ''
    if (cp >= 0x0900 && cp <= 0x0dff) {
      const o = (cp - 0x0900) % 0x80
      if (BRAHMIC[o]) cls = BRAHMIC[o]
      else if (first && BRAHMIC_VOWEL(o)) cls = 'A'
      else if (o >= 0x66 && o <= 0x6f) cls = String(o - 0x66) // native digits
    } else if (ch >= 'A' && ch <= 'Z') cls = ch // digraph class from above
    else if (LATIN[ch]) cls = LATIN[ch]
    else if (LATIN_VOWELS.has(ch)) cls = first ? (ch === 'y' ? 'J' : 'A') : ''
    else if (/\p{Nd}/u.test(ch)) cls = ch
    else if (!/\p{M}/u.test(ch)) cls = ch // other scripts: keep the letter itself
    first = false
    if (cls && !out.endsWith(cls)) out += cls
  }
  if (out.length < 2) return out
  // Medial "h" is mostly aspiration in romanised Indic; a nasal before a stop is the anusvara
  // ("hindi" / हिंदी / हिन्दी, "jayenge" / जाएंगे): drop both so every spelling keys the same.
  return out.replace(/(?<=.)H(?=.)/g, '').replace(/[NM](?=[KGCJTDPB])/g, '') || out
}

let bufA = new Int32Array(64)
let bufB = new Int32Array(64)

/** Levenshtein distance between two code-point arrays (shared buffers, no allocation). */
function distance(x: readonly number[], y: readonly number[]): number {
  if (!x.length) return y.length
  if (!y.length) return x.length
  if (bufA.length <= y.length) {
    bufA = new Int32Array(y.length * 2 + 1)
    bufB = new Int32Array(y.length * 2 + 1)
  }
  let prev = bufA
  let cur = bufB
  for (let j = 0; j <= y.length; j++) prev[j] = j
  for (let i = 1; i <= x.length; i++) {
    cur[0] = i
    const xi = x[i - 1]
    for (let j = 1; j <= y.length; j++) {
      const sub = prev[j - 1] + (xi === y[j - 1] ? 0 : 1)
      const del = prev[j] + 1
      const ins = cur[j - 1] + 1
      cur[j] = sub < del ? (sub < ins ? sub : ins) : del < ins ? del : ins
    }
    const t = prev
    prev = cur
    cur = t
  }
  return prev[y.length]
}

const codes = (s: string) => Array.from(s, (c) => c.codePointAt(0)!)

/** Levenshtein distance over code points. */
export function editDistance(a: string, b: string): number {
  return a === b ? 0 : distance(codes(a), codes(b))
}

const ratio = (a: readonly number[], b: readonly number[]) => {
  const len = Math.max(a.length, b.length)
  if (!len) return 1
  // Cheap bound first: the length difference alone already caps the similarity.
  if (Math.min(a.length, b.length) / len < 0.34) return 1 - Math.abs(a.length - b.length) / len
  return 1 - distance(a, b) / len
}

export interface TokenKeys {
  norm: string
  key: string
  /** Code points of norm / key (cached for the DP). */
  nc: number[]
  kc: number[]
}

export function tokenKeys(text: string): TokenKeys {
  const norm = normalizeToken(text)
  const key = phoneticKey(text)
  return { norm, key, nc: codes(norm), kc: codes(key) }
}

/**
 * Similarity 0..1 of two tokens: exact (after normalisation) = 1, otherwise the best of spelling
 * similarity and (slightly discounted) phonetic-skeleton similarity.
 */
export function tokenSimilarity(a: TokenKeys, b: TokenKeys): number {
  if (a.norm === b.norm) return a.norm ? 1 : 0
  const spell = ratio(a.nc, b.nc)
  if (!a.key || !b.key) return spell
  if (a.key === b.key) return Math.max(spell, a.key.length >= 2 ? 0.85 : 0.6)
  return Math.max(spell, 0.8 * ratio(a.kc, b.kc))
}
