import type { TimeRange } from '../engine'
import type { SubCue } from '../ai/translate'
import type { AiFx } from '../ai/fx'
import type { AudioPro } from '../audio/settings'
import type { DubSettings } from '../dub/settings'
import type { BeatSync } from '../beat/settings'
import { DEFAULT_STYLE_ID } from '../captions/presets'
import { DEFAULT_BRAND, type BrandKit, type WordMeta } from '../captions/types'
import type { Overlays } from '../captions/overlays'
import type { Broll } from '../broll/types'
import type { CensorSettings } from '../censor'
import type { ScriptSettings } from '../translit'
import type { SpeakerSettings } from '../speakers/types'
import { DEFAULT_REFRAME, type Reframe } from '../render/frame'
import type { EditorWord } from '../timeline/edit'
import type { WordFix } from '../wordfix/types'

export interface MediaInfo {
  name: string
  type: string
  size: number
  width: number
  height: number
  duration: number
}

export interface CutSettings {
  silences: boolean
  fillers: boolean
  minGapSec: number
  padSec: number
}

export interface Project {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  media: MediaInfo | null
  language: string | null
  words: EditorWord[]
  meta: Record<string, WordMeta>
  /** Removed source ranges from automatic silence / filler cutting. */
  autoCuts: TimeRange[]
  cutSettings: CutSettings
  styleId: string
  brand: BrandKit
  reframe: Reframe
  /** Bilingual mode: translated second line, one cue per sentence (AI panel). */
  subtitles?: SubCue[]
  /** Stickers, progress bar and title card (Style panel → Overlays). */
  overlays?: Overlays
  /** AI motion & sound: auto-zoom, face-tracking reframe, auto SFX (AI panel). */
  fx?: AiFx
  /** Pro audio: noise removal, loudness normalisation, music bed with auto-ducking (Audio panel). */
  audio?: AudioPro
  /** B-roll lane: local images, GIFs and clips over the main video (B-roll panel). */
  broll?: Broll
  /** Auto profanity censor (Cuts panel), with per-word overrides. */
  censor?: CensorSettings
  /** Caption script: native (Bengali / Devanagari) or Roman (Banglish / Hinglish), Style panel. */
  captionScript?: ScriptSettings
  /** Last script pasted for script-guided captions (kept to re-align after a re-transcribe). */
  script?: { text: string; lineBreaks?: boolean }
  /** On-device AI dubbing: translated voice-over with the original ducked (Dub panel). */
  dub?: DubSettings
  /** Beat sync: caption pops, zoom punches and B-roll cuts on the music's beat (Audio panel). */
  beat?: BeatSync
  /** Speaker colours / styles and podcast multicam (AI panel → Speakers). */
  speakers?: SpeakerSettings
  /** Template last applied from the Style panel's Templates gallery (highlights its card). */
  templateId?: string
  /** AI word fixes: retyped words re-voiced on-device (or bleeped), with their patch audio. */
  wordFixes?: WordFix[]
  /** What went into this edit, for Content Credentials on export (e.g. an AI voice or dub). */
  provenance?: { aiVoice?: boolean }
}

export const DEFAULT_CUTS: CutSettings = { silences: true, fillers: true, minGapSec: 0.5, padSec: 0.1 }

export function newId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
}

export function createProject(media: MediaInfo | null, name?: string): Project {
  const now = Date.now()
  return {
    id: newId(),
    name: name ?? media?.name.replace(/\.[^.]+$/, '') ?? 'Untitled',
    createdAt: now,
    updatedAt: now,
    media,
    language: null,
    words: [],
    meta: {},
    autoCuts: [],
    cutSettings: { ...DEFAULT_CUTS },
    styleId: DEFAULT_STYLE_ID,
    brand: { ...DEFAULT_BRAND },
    reframe: {
      ...DEFAULT_REFRAME,
      aspect: media && media.width > media.height ? '9:16' : media && media.width === media.height ? '1:1' : '9:16',
    },
  }
}
