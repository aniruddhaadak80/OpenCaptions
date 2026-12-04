/**
 * AI dubbing settings (persisted on the project). The dub is a translated voice-over: one
 * synthesized line per transcript segment, time-fitted to where the original line was spoken,
 * with the original voice ducked underneath. Everything runs on this device.
 */
export type DubEngine = 'kokoro' | 'mms' | 'system'
/** What the burned-in captions show once a dub exists. */
export type DubCaptions = 'translated' | 'bilingual' | 'original'

export interface DubSegment {
  /** Stable id (cache key for its audio clip). */
  id: string
  /** Source-timeline span of the original line, seconds. */
  start: number
  end: number
  /** Original line (source language). */
  src: string
  /** Translated line that is spoken. */
  text: string
}

export interface DubSettings {
  /** Mix the dub into the preview and the export. */
  enabled: boolean
  /** Spoken language (ISO 639-1). */
  target: string
  /** Language of `src` lines. */
  sourceLang: string
  engine: DubEngine
  /** Voice id inside the engine (Kokoro voice name, MMS model language, or a system voice URI). */
  voice: string
  captions: DubCaptions
  /** Level of the original audio under the dub, dB (-60 = muted). */
  originalDb: number
  /** Dub level, dB. */
  dubDb: number
  segments: DubSegment[]
  /** Changes whenever the clips are re-synthesized (cache key for the stored audio). */
  audioKey: string
}

export const DEFAULT_DUB: DubSettings = {
  enabled: false,
  target: 'hi',
  sourceLang: 'en',
  engine: 'kokoro',
  voice: 'hf_alpha',
  captions: 'translated',
  originalDb: -18,
  dubDb: 0,
  segments: [],
  audioKey: '',
}

export function dubOf(p: { dub?: Partial<DubSettings> }): DubSettings {
  return p.dub ? { ...DEFAULT_DUB, ...p.dub, segments: p.dub.segments ?? [] } : DEFAULT_DUB
}

/** True when a dub with lines exists and is switched on. */
export function dubActive(d: DubSettings): boolean {
  return d.enabled && d.segments.length > 0
}

/** True when the dub ends up in the exported file (system voices are preview-only). */
export function dubExportable(d: DubSettings): boolean {
  return dubActive(d) && d.engine !== 'system' && !!d.audioKey
}

/** Visible label burned into dubbed exports and drawn on the preview (always on). */
export const AI_DUB_LABEL = 'AI dubbed'
