/**
 * English text → Kokoro phonemes. The G2P is `phonemize` (MIT, rule-based + lexicon, pure JS):
 * we avoid espeak-ng (GPL-3.0) builds such as the `phonemizer` package. This module only
 * normalises its IPA to Kokoro's vocabulary, so it stays pure and testable; the worker passes
 * the G2P in.
 */

/** Characters Kokoro's tokenizer keeps (from its tokenizer.json normalizer). */
const KOKORO_CHARS = new Set(
  Array.from(
    ' !"$(),.:;?AIOQSTWYabcdefhijklmnopqrstuvwxyzæçðøŋœɐɑɒɔɕɖəɚɛɜɟɡɣɤɥɨɪɯɰɲɳɴɸɹɻɽɾʁʂʃʈʊʋʌʎʒʔʝʣʤʥʦʧʨʰʲˈˌː\u0303βθχᵊᵝᵻ—“”…',
  ),
)

/** Map phonemize's General American IPA onto symbols Kokoro was trained on. */
export function toKokoroIpa(ipa: string): string {
  const s = ipa
    .replace(/ɫ/g, 'l')
    .replace(/ɝ/g, 'ɜɹ')
    .replace(/r/g, 'ɹ')
    .replace(/g/g, 'ɡ')
    .replace(/x/g, 'k')
    .replace(/ʲ/g, 'j')
    .replace(/ɬ/g, 'l')
    .replace(/[‘’]/g, "'")
    .replace(/'/g, '')
  return Array.from(s)
    .filter((c) => KOKORO_CHARS.has(c))
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Light text normalisation before G2P (numbers are expanded by phonemize itself). */
export function normalizeEnglish(text: string): string {
  return text
    .replace(/[“”]/g, '"')
    .replace(/&/g, ' and ')
    .replace(/\bDr\.(?= [A-Z])/g, 'Doctor')
    .replace(/\bMr\./g, 'Mister')
    .replace(/\bMrs\./g, 'Missus')
    .replace(/\s+/g, ' ')
    .trim()
}

/** English sentence → Kokoro phonemes using the given G2P. */
export function englishToKokoro(text: string, g2p: (t: string) => string): string {
  return toKokoroIpa(g2p(normalizeEnglish(text)))
}
