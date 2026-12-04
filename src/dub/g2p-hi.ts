/**
 * Rule-based Hindi (Devanagari) → IPA for the Kokoro Hindi voices. Devanagari is close to
 * phonemic; the main rule is schwa deletion (word-final, and medial in a VC_CV context, applied
 * right to left). Output only uses symbols in Kokoro's vocabulary (no dental or breathy
 * diacritics, which its tokenizer drops). Pure, no dependencies: our own code (MIT).
 */

const VOWELS: Record<string, string> = {
  'अ': 'ə', 'आ': 'aː', 'इ': 'ɪ', 'ई': 'iː', 'उ': 'ʊ', 'ऊ': 'uː', 'ऋ': 'ɾɪ', 'ए': 'eː', 'ऐ': 'ɛː', 'ओ': 'oː', 'औ': 'ɔː', 'ऑ': 'ɔ', 'ऍ': 'ɛ',
}
const MATRAS: Record<string, string> = {
  'ा': 'aː', 'ि': 'ɪ', 'ी': 'iː', 'ु': 'ʊ', 'ू': 'uː', 'ृ': 'ɾɪ', 'े': 'eː', 'ै': 'ɛː', 'ो': 'oː', 'ौ': 'ɔː', 'ॉ': 'ɔ', 'ॅ': 'ɛ',
}
const CONSONANTS: Record<string, string> = {
  'क': 'k', 'ख': 'kʰ', 'ग': 'ɡ', 'घ': 'ɡʰ', 'ङ': 'ŋ',
  'च': 'tʃ', 'छ': 'tʃʰ', 'ज': 'dʒ', 'झ': 'dʒʰ', 'ञ': 'ɲ',
  'ट': 'ʈ', 'ठ': 'ʈʰ', 'ड': 'ɖ', 'ढ': 'ɖʰ', 'ण': 'ɳ',
  'त': 't', 'थ': 'tʰ', 'द': 'd', 'ध': 'dʰ', 'न': 'n',
  'प': 'p', 'फ': 'pʰ', 'ब': 'b', 'भ': 'bʰ', 'म': 'm',
  'य': 'j', 'र': 'ɾ', 'ल': 'l', 'व': 'ʋ', 'श': 'ʃ', 'ष': 'ʃ', 'स': 's', 'ह': 'h', 'ळ': 'ɭ',
  // Precomposed nukta letters.
  'क़': 'k', 'ख़': 'x', 'ग़': 'ɣ', 'ज़': 'z', 'ड़': 'ɽ', 'ढ़': 'ɽʰ', 'फ़': 'f', 'य़': 'j',
}
/** Consonant + nukta (decomposed form). */
const NUKTA: Record<string, string> = { 'क': 'k', 'ख': 'x', 'ग': 'ɣ', 'ज': 'z', 'ड': 'ɽ', 'ढ': 'ɽʰ', 'फ': 'f', 'य': 'j' }
const VIRAMA = '्'
const ANUSVARA = 'ं'
const CHANDRABINDU = 'ँ'
const VISARGA = 'ः'
const NUKTA_SIGN = '़'
const DIGITS = ['शून्य', 'एक', 'दो', 'तीन', 'चार', 'पाँच', 'छह', 'सात', 'आठ', 'नौ']

type Unit =
  | { kind: 'c'; ipa: string; vowel: string | null; schwa: boolean; nasal: boolean; coda: string }
  | { kind: 'v'; ipa: string; nasal: boolean; coda: string }

function parseWord(word: string): Unit[] {
  const units: Unit[] = []
  const chars = Array.from(word.normalize('NFC'))
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]
    const last = units[units.length - 1]
    if (CONSONANTS[ch] !== undefined) {
      let ipa = CONSONANTS[ch]
      if (chars[i + 1] === NUKTA_SIGN) {
        ipa = NUKTA[ch] ?? ipa
        i++
      }
      units.push({ kind: 'c', ipa, vowel: 'ə', schwa: true, nasal: false, coda: '' })
    } else if (MATRAS[ch] !== undefined && last?.kind === 'c') {
      last.vowel = MATRAS[ch]
      last.schwa = false
    } else if (ch === VIRAMA && last?.kind === 'c') {
      last.vowel = null
      last.schwa = false
    } else if (VOWELS[ch] !== undefined) {
      units.push({ kind: 'v', ipa: VOWELS[ch], nasal: false, coda: '' })
    } else if ((ch === ANUSVARA || ch === CHANDRABINDU) && last) {
      last.nasal = true
      // A nasal sign keeps its syllable's schwa.
      if (last.kind === 'c' && last.vowel === 'ə') last.schwa = false
    } else if (ch === VISARGA && last) {
      last.coda += 'h'
    }
  }
  return units
}

const hasVowel = (u: Unit | undefined) => !!u && (u.kind === 'v' || u.vowel !== null)

/** Schwa deletion, right to left: word-final, then VC_CV. */
function deleteSchwas(units: Unit[]): void {
  const n = units.length
  if (n < 2) return
  const lastU = units[n - 1]
  if (lastU.kind === 'c' && lastU.schwa) lastU.vowel = null
  for (let i = n - 2; i >= 1; i--) {
    const u = units[i]
    if (u.kind !== 'c' || !u.schwa) continue
    const prev = units[i - 1]
    const next = units[i + 1]
    if (hasVowel(prev) && next.kind === 'c' && next.vowel !== null) {
      u.vowel = null
      // Keep the following syllable's schwa (avoid deleting two in a row).
      if (next.schwa) next.schwa = false
    }
  }
}

const LABIAL = /^(p|b|m)/
const VELAR = /^(k|ɡ|x|ɣ)/
const RETRO = /^(ʈ|ɖ|ɳ)/
const PALATAL = /^(tʃ|dʒ|ɲ)/

function render(units: Unit[]): string {
  let out = ''
  units.forEach((u, i) => {
    const next = units[i + 1]
    const nasalCoda = () => {
      const nx = next?.kind === 'c' ? next.ipa : ''
      if (LABIAL.test(nx)) return 'm'
      if (VELAR.test(nx)) return 'ŋ'
      if (RETRO.test(nx)) return 'ɳ'
      if (PALATAL.test(nx)) return 'ɲ'
      return 'n'
    }
    if (u.kind === 'v') {
      out += u.ipa
      if (u.nasal) out += next?.kind === 'c' ? nasalCoda() : '\u0303'
    } else {
      out += u.ipa
      if (u.vowel) {
        out += u.vowel
        if (u.nasal) out += next?.kind === 'c' ? nasalCoda() : '\u0303'
      } else if (u.nasal) out += 'n'
    }
    out += u.coda
  })
  return out
}

/** One Devanagari word → IPA. */
export function hindiWordToIpa(word: string): string {
  const units = parseWord(word)
  if (!units.length) return ''
  deleteSchwas(units)
  return render(units)
}

const DEVA_WORD = /[\u0900-\u0963\u0971-\u097F]+/
const TOKEN = /[\u0900-\u0963\u0971-\u097F]+|[0-9\u0966-\u096F]+|[A-Za-z']+|[.,!?;:।॥…—-]|\s+/g

/**
 * Hindi sentence → Kokoro phoneme string. Latin words (code-mixed Hinglish) go through
 * `latin` (English G2P) when given; digits are read one by one.
 */
export function hindiToIpa(text: string, latin?: (word: string) => string): string {
  const parts: string[] = []
  for (const m of text.normalize('NFC').matchAll(TOKEN)) {
    const tok = m[0]
    if (/^\s+$/.test(tok)) parts.push(' ')
    else if (DEVA_WORD.test(tok)) parts.push(hindiWordToIpa(tok))
    else if (/^[0-9\u0966-\u096F]+$/.test(tok)) {
      const digits = Array.from(tok).map((d) => DIGITS[d.charCodeAt(0) >= 0x0966 ? d.charCodeAt(0) - 0x0966 : Number(d)])
      parts.push(digits.map(hindiWordToIpa).join(' '))
    } else if (/^[A-Za-z']+$/.test(tok)) parts.push(latin ? latin(tok) : '')
    else if (tok === '।' || tok === '॥') parts.push('.')
    else if (tok === '-' ) parts.push(' ')
    else parts.push(tok)
  }
  return parts
    .join('')
    .replace(/\s+([.,!?;:…])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}
