/**
 * Speaker diarization + podcast multicam settings (persisted on the project).
 *
 * Speakers are identified by the name stored on each word (`EditorWord.speaker`), so renaming a
 * speaker in the transcript, the Speakers section or an imported WebVTT `<v Name>` file all use the
 * same key. Per-speaker looks (colour, caption style, seat / camera) live in `profiles`, keyed by
 * that name.
 */

/** How speaker colours are applied to the captions. */
export type SpeakerColorTarget = 'text' | 'active'

/** Which diarization engine to run. */
export type DiarizeEngine = 'quick' | 'neural'

export interface SpeakerProfile {
  /** Caption colour for this speaker (#rrggbb). Falls back to the palette by speaker order. */
  color?: string
  /** Caption style preset for this speaker's lines (null / missing = the project style). */
  styleId?: string | null
  /** Face seat (index into `multicam.seats`) this speaker sits in, for wide-shot reframing. */
  seat?: number | null
  /** Camera this speaker is filmed by: 0 = main video, 1 = second camera. */
  cam?: 0 | 1
}

/** One face position found in a wide shot (normalised source coordinates). */
export interface FaceSeat {
  x: number
  y: number
  /** Face box height / frame height. */
  size: number
  /** Share of analysed frames with a face here (0..1). */
  presence: number
}

/** A second camera angle, synced to the main video by audio cross-correlation. */
export interface SecondCamera {
  /** Blob id in the media asset store (persisted like B-roll media). */
  assetId: string
  name: string
  width: number
  height: number
  duration: number
  /** Camera-B time = main source time + offset (seconds). */
  offset: number
  /** Sync confidence 0..1 (peak sharpness of the cross-correlation). */
  confidence: number
}

export type MulticamTransition = 'cut' | 'smooth'

export interface MulticamSettings {
  enabled: boolean
  /** Minimum seconds on one shot before cutting to another speaker. */
  minShot: number
  transition: MulticamTransition
  /** Extra zoom on the active speaker in a wide shot (1 = just the reframe crop). */
  zoom: number
  /** Face seats found in the main video (left to right). */
  seats: FaceSeat[]
  /** Optional second camera file. */
  camB: SecondCamera | null
}

export interface SpeakerSettings {
  /** Colour each speaker's captions. */
  colorCaptions: boolean
  colorTarget: SpeakerColorTarget
  profiles: Record<string, SpeakerProfile>
  multicam: MulticamSettings
}

export const DEFAULT_MULTICAM: MulticamSettings = {
  enabled: false,
  minShot: 2,
  transition: 'cut',
  zoom: 1.15,
  seats: [],
  camB: null,
}

export const DEFAULT_SPEAKERS: SpeakerSettings = {
  colorCaptions: true,
  colorTarget: 'text',
  profiles: {},
  multicam: DEFAULT_MULTICAM,
}

/**
 * Speaker palette: bright, distinct colours that read on video with the usual dark stroke /
 * shadow (each has >= 4.5:1 contrast against black).
 */
export const SPEAKER_COLORS = ['#FACC15', '#38BDF8', '#F472B6', '#4ADE80', '#FB923C', '#A78BFA', '#2DD4BF', '#F87171'] as const

export function speakersOf(p: { speakers?: Partial<SpeakerSettings> | null }): SpeakerSettings {
  const s = p.speakers
  if (!s) return DEFAULT_SPEAKERS
  return {
    ...DEFAULT_SPEAKERS,
    ...s,
    profiles: { ...(s.profiles ?? {}) },
    multicam: { ...DEFAULT_MULTICAM, ...(s.multicam ?? {}) },
  }
}

/** Speaker names in order of first appearance. */
export function speakerNames(words: readonly { speaker?: string }[]): string[] {
  const seen: string[] = []
  const set = new Set<string>()
  for (const w of words) {
    if (w.speaker && !set.has(w.speaker)) {
      set.add(w.speaker)
      seen.push(w.speaker)
    }
  }
  return seen
}

/** The colour used for a speaker (profile colour, else the palette by order). */
export function speakerColor(settings: SpeakerSettings, names: readonly string[], name: string): string {
  const c = settings.profiles[name]?.color
  if (c && /^#[0-9a-f]{6}$/i.test(c)) return c
  const i = Math.max(0, names.indexOf(name))
  return SPEAKER_COLORS[i % SPEAKER_COLORS.length]
}
