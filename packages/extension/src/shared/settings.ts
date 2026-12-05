import { PRESETS, DEFAULT_STYLE_ID } from '../../../../src/captions/presets'
import { isSupportedLanguage } from '../../../../src/engine/languages'

/** User choices made in the popup, saved in chrome.storage.local. */
export interface ExtensionSettings {
  /** Whisper language code, or "auto" to detect it from the first seconds of audio. */
  language: string
  /** Whisper checkpoint: tiny is fastest (~41 MB on WASM), base is more accurate (~77 MB). */
  model: 'tiny' | 'base'
  /** Caption style id from the app's presets. */
  styleId: string
  /** Caption size multiplier. */
  size: number
  /** Vertical centre of the captions over the video, 0 (top) .. 1 (bottom). */
  position: number
  /** Translation target language for a second line, or "" for none. */
  translateTo: string
}

export const DEFAULT_SETTINGS: ExtensionSettings = {
  language: 'auto',
  model: 'tiny',
  styleId: DEFAULT_STYLE_ID,
  size: 1,
  position: 0.82,
  translateTo: '',
}

export const SIZE_CHOICES = [0.75, 1, 1.3] as const
export const POSITION_CHOICES = [0.18, 0.5, 0.82] as const

/** Languages offered for the translation line (Chrome's on-device Translator API pairs). */
export const TRANSLATE_TARGETS = ['en', 'bn', 'hi', 'ta', 'te', 'mr', 'es', 'fr', 'de', 'pt', 'ar', 'ja', 'zh'] as const

const STYLE_IDS = new Set(PRESETS.map((p) => p.id))

function closest(value: unknown, choices: readonly number[], fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return choices.reduce((a, b) => (Math.abs(b - value) < Math.abs(a - value) ? b : a))
}

/** Coerce anything (stored data, a message) into valid settings; unknown keys are dropped. */
export function sanitizeSettings(raw: unknown): ExtensionSettings {
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
  const d = DEFAULT_SETTINGS
  return {
    language: typeof r.language === 'string' && (r.language === 'auto' || isSupportedLanguage(r.language)) ? r.language : d.language,
    model: r.model === 'base' || r.model === 'tiny' ? r.model : d.model,
    styleId: typeof r.styleId === 'string' && STYLE_IDS.has(r.styleId) ? r.styleId : d.styleId,
    size: closest(r.size, SIZE_CHOICES, d.size),
    position: closest(r.position, POSITION_CHOICES, d.position),
    translateTo:
      typeof r.translateTo === 'string' && (TRANSLATE_TARGETS as readonly string[]).includes(r.translateTo) ? r.translateTo : '',
  }
}
