/**
 * Voice catalog for on-device dubbing. Only permissively licensed models are offered by
 * default; MMS-TTS is CC-BY-NC-4.0 (non-commercial) and is an opt-in download behind a
 * licence notice. Nothing downloads until the user generates a dub.
 */
import type { DubEngine } from './settings'

export interface VoiceOption {
  engine: DubEngine
  /** Voice id inside the engine. */
  id: string
  /** Display name (not translated: voice names). */
  name: string
  gender?: 'f' | 'm'
  lang: string
}

export interface EngineInfo {
  engine: Exclude<DubEngine, 'system'>
  /** Hugging Face model repo. */
  model: string
  /** One-time download, MB (approximate). */
  sizeMB: number
  licence: 'Apache-2.0' | 'CC-BY-NC-4.0'
  /** Free for commercial use. */
  commercial: boolean
  sampleRate: number
}

export const KOKORO: EngineInfo = {
  engine: 'kokoro',
  model: 'onnx-community/Kokoro-82M-v1.0-ONNX',
  sizeMB: 92,
  licence: 'Apache-2.0',
  commercial: true,
  sampleRate: 24000,
}
export const KOKORO_DTYPE = 'q8'

/** Kokoro voices we can drive with a permissive G2P (English: phonemize, MIT; Hindi: our own rules). */
export const KOKORO_VOICES: VoiceOption[] = [
  { engine: 'kokoro', id: 'af_heart', name: 'Heart', gender: 'f', lang: 'en' },
  { engine: 'kokoro', id: 'af_bella', name: 'Bella', gender: 'f', lang: 'en' },
  { engine: 'kokoro', id: 'am_michael', name: 'Michael', gender: 'm', lang: 'en' },
  { engine: 'kokoro', id: 'am_fenrir', name: 'Fenrir', gender: 'm', lang: 'en' },
  { engine: 'kokoro', id: 'bf_emma', name: 'Emma (UK)', gender: 'f', lang: 'en' },
  { engine: 'kokoro', id: 'bm_george', name: 'George (UK)', gender: 'm', lang: 'en' },
  { engine: 'kokoro', id: 'hf_alpha', name: 'Alpha', gender: 'f', lang: 'hi' },
  { engine: 'kokoro', id: 'hf_beta', name: 'Beta', gender: 'f', lang: 'hi' },
  { engine: 'kokoro', id: 'hm_omega', name: 'Omega', gender: 'm', lang: 'hi' },
  { engine: 'kokoro', id: 'hm_psi', name: 'Psi', gender: 'm', lang: 'hi' },
]

export interface MmsModel {
  lang: string
  model: string
  sizeMB: number
  /** Repo keeps model.onnx at its root instead of onnx/. */
  rootOnnx?: boolean
  /** Quantized file available (model_quantized.onnx). */
  quantized?: boolean
}

/** MMS-TTS (VITS) ONNX ports usable by transformers.js; character tokenizers, no uroman. */
export const MMS_MODELS: MmsModel[] = [
  { lang: 'bn', model: 'naklitechie/mms-tts-bn-ONNX', sizeMB: 115, rootOnnx: true },
  { lang: 'hi', model: 'Xenova/mms-tts-hin', sizeMB: 38, quantized: true },
  { lang: 'en', model: 'Xenova/mms-tts-eng', sizeMB: 38, quantized: true },
  { lang: 'es', model: 'Xenova/mms-tts-spa', sizeMB: 38, quantized: true },
  { lang: 'fr', model: 'Xenova/mms-tts-fra', sizeMB: 38, quantized: true },
  { lang: 'de', model: 'Xenova/mms-tts-deu', sizeMB: 38, quantized: true },
  { lang: 'pt', model: 'Xenova/mms-tts-por', sizeMB: 38, quantized: true },
  { lang: 'ta', model: 'naklitechie/mms-tts-ta-ONNX', sizeMB: 115, rootOnnx: true },
  { lang: 'te', model: 'naklitechie/mms-tts-te-ONNX', sizeMB: 115, rootOnnx: true },
  { lang: 'mr', model: 'naklitechie/mms-tts-mr-ONNX', sizeMB: 115, rootOnnx: true },
]

export const MMS: Omit<EngineInfo, 'model' | 'sizeMB'> = { engine: 'mms', licence: 'CC-BY-NC-4.0', commercial: false, sampleRate: 16000 }

/** Languages a dub can be spoken in (subset of the caption translation targets). */
export const DUB_LANGS = ['hi', 'bn', 'en', 'es', 'fr', 'de', 'pt', 'ta', 'te', 'mr'] as const

export function mmsModel(lang: string): MmsModel | undefined {
  return MMS_MODELS.find((m) => m.lang === lang)
}

export function kokoroVoices(lang: string): VoiceOption[] {
  return KOKORO_VOICES.filter((v) => v.lang === lang)
}

/** Engines that can speak `lang`, best first. System voices are always a (preview-only) fallback. */
export function enginesFor(lang: string): DubEngine[] {
  const out: DubEngine[] = []
  if (kokoroVoices(lang).length) out.push('kokoro')
  if (mmsModel(lang)) out.push('mms')
  out.push('system')
  return out
}

/** The default voice for an engine + language (empty for system: the browser picks). */
export function defaultVoice(engine: DubEngine, lang: string): string {
  if (engine === 'kokoro') return kokoroVoices(lang)[0]?.id ?? ''
  if (engine === 'mms') return mmsModel(lang)?.lang ?? ''
  return ''
}

/** Is a request for `engine`/`voice`/`lang` something the worker can run? */
export function validVoice(engine: DubEngine, voice: string, lang: string): boolean {
  if (engine === 'kokoro') return KOKORO_VOICES.some((v) => v.id === voice && v.lang === lang)
  if (engine === 'mms') return !!mmsModel(lang)
  return true
}
