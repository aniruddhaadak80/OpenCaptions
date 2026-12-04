/**
 * Caption script: show Bengali / Hindi captions in their native script or in Roman letters
 * (Banglish / Hinglish). A display-time transform: the transcript keeps the words Whisper
 * heard, and every caption word maps 1:1 to its Roman spelling with the same id and timing,
 * so cuts, emphasis, styles, censoring and subtitle exports all keep working.
 */
import type { SubCue } from '../ai/translate'
import { romanizeText, romanizeWord, type RomanizeOptions } from './translit'

export type ScriptMode = 'native' | 'roman'

export interface ScriptSettings {
  mode: ScriptMode
  /** Use IndicXlit model spellings for words the built-in list doesn't know. */
  ai: boolean
  /** IndicXlit output per native word (NFC), filled when AI spelling runs. */
  model?: Record<string, string>
}

export const DEFAULT_SCRIPT: ScriptSettings = { mode: 'native', ai: false }

export function scriptSettingsOf(p: { captionScript?: Partial<ScriptSettings> | null }): ScriptSettings {
  const s = p.captionScript
  return {
    mode: s?.mode === 'roman' ? 'roman' : 'native',
    ai: !!s?.ai,
    model: s?.model && typeof s.model === 'object' ? s.model : undefined,
  }
}

export interface ScriptContext {
  settings: ScriptSettings
  userDict: Readonly<Record<string, string>>
  language?: string | null
}

function options(ctx: ScriptContext): RomanizeOptions {
  return { userDict: ctx.userDict, model: ctx.settings.ai ? ctx.settings.model : undefined, language: ctx.language }
}

/**
 * Caption words in the chosen script. Native mode returns the input untouched; Roman mode
 * returns new word objects with only `text` changed (ids, timing and flags preserved).
 */
export function applyScript<W extends { text: string }>(words: readonly W[], ctx: ScriptContext): W[] {
  if (ctx.settings.mode !== 'roman') return words as W[]
  const opts = options(ctx)
  return words.map((w) => {
    const text = romanizeWord(w.text, opts)
    return text === w.text ? w : { ...w, text }
  })
}

/** Bilingual second-line cues in the chosen script (a Hindi / Bengali translation reads as Roman too). */
export function applyScriptToCues(cues: readonly SubCue[] | undefined, ctx: ScriptContext): SubCue[] | undefined {
  if (!cues || ctx.settings.mode !== 'roman') return cues as SubCue[] | undefined
  const opts = options(ctx)
  return cues.map((c) => ({ ...c, text: romanizeText(c.text, opts) }))
}

export { romanizeText, romanizeWord, hasIndic, detectScript, codeSwitchStats, nativeWordsNeedingModel } from './translit'
