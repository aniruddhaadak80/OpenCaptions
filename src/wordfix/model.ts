/**
 * The voice-cloning model behind the AI word fix, and where its weights may come from.
 *
 * Chatterbox (Resemble AI, MIT licence) exported to ONNX by onnx-community, run with
 * transformers.js v4 (which already powers transcription and dubbing). It clones a voice from a
 * few seconds of reference audio, so a fix sounds like the person who said the rest of the line.
 * English only; other languages fall back to Cut / Beep.
 */

export const WORDFIX_MODEL = {
  id: 'onnx-community/chatterbox-ONNX',
  name: 'Chatterbox',
  license: 'MIT',
  /** Original weights + model card. */
  source: 'https://huggingface.co/ResembleAI/chatterbox',
  card: 'https://huggingface.co/onnx-community/chatterbox-ONNX',
  sampleRate: 24000,
  /** Per-session dtypes: the 0.5B language model is 4-bit; the encoder/decoder only ship in fp32. */
  dtype: { embed_tokens: 'fp32', speech_encoder: 'fp32', language_model: 'q4', conditional_decoder: 'fp32' },
  /**
   * One-time download, MB, from the hub's file sizes (Dec 2026): speech_encoder 591.3 +
   * conditional_decoder 534.0 + language_model_q4 353.6 + embed_tokens 61.6 + graphs/tokenizer ~8.
   */
  sizeMb: 1549,
  /** The file whose presence in the cache means "downloaded". */
  mainFile: 'onnx/language_model_q4.onnx_data',
  languages: ['en'] as readonly string[],
} as const

/** How an AI word fix is named in the Content Credentials manifest. */
export const AI_WORD_FIX_CREDIT = 'AI word fix: words re-voiced with an on-device voice clone (Chatterbox)'

/** Hosts model weights may be fetched from (mirrors the CSP connect-src). */
export const MODEL_HOSTS = ['huggingface.co'] as const
const MODEL_HOST_SUFFIXES = ['.huggingface.co', '.hf.co'] as const

/** Is `url` an https URL on an allow-listed model host? */
export function isAllowedModelUrl(url: string): boolean {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return false
  }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return false
  const h = u.hostname.toLowerCase()
  return (MODEL_HOSTS as readonly string[]).includes(h) || MODEL_HOST_SUFFIXES.some((s) => h.endsWith(s) && h.length > s.length)
}

export function modelFileUrl(file: string): string {
  return `https://huggingface.co/${WORDFIX_MODEL.id}/resolve/main/${file}`
}

/** Can the voice model speak this transcript language? */
export function voiceLanguageSupported(lang: string | null | undefined): boolean {
  const base = (lang ?? 'en').toLowerCase().split(/[-_]/)[0]
  return WORDFIX_MODEL.languages.includes(base)
}

/** Reference audio limits for cloning (seconds). */
export const REF_MIN_SEC = 2
export const REF_MAX_SEC = 12
