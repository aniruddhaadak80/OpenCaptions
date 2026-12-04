/**
 * Render-time speaker data shared by the preview and the export worker (pure, structured-clonable):
 * per-speaker caption looks and the multicam shot list.
 */
import { getPreset } from '../captions/presets'
import type { BrandKit, CaptionStyle } from '../captions/types'
import type { CaptionPage, Word } from '../engine/types'
import { findPage } from '../render/captions'
import { buildShots, speakerTurns, type CamShot, type MulticamPlan } from './shots'
import { speakerColor, speakerNames, speakersOf, type SpeakerSettings } from './types'

export interface SpeakerLook {
  color?: string
  /** Full caption style for this speaker, when it overrides the project style. */
  style?: CaptionStyle
}

export interface SpeakerCaptionPlan {
  target: SpeakerSettings['colorTarget']
  colorize: boolean
  looks: Record<string, SpeakerLook>
}

type SpeakerWord = Word & { speaker?: string }

/** Caption looks per speaker, or undefined when nothing speaker-specific is drawn. */
export function buildSpeakerCaptionPlan(p: { speakers?: Partial<SpeakerSettings> | null }, words: readonly SpeakerWord[]): SpeakerCaptionPlan | undefined {
  const names = speakerNames(words)
  if (!names.length) return undefined
  const s = speakersOf(p)
  const looks: Record<string, SpeakerLook> = {}
  let any = false
  for (const name of names) {
    const prof = s.profiles[name]
    const look: SpeakerLook = {}
    if (s.colorCaptions && names.length > 1) look.color = speakerColor(s, names, name)
    if (prof?.styleId) look.style = getPreset(prof.styleId)
    if (look.color || look.style) any = true
    looks[name] = look
  }
  return any ? { target: s.colorTarget, colorize: s.colorCaptions, looks } : undefined
}

/** The speaker of a caption page (its first word's; pages split at speaker changes). */
export function pageSpeaker(page: CaptionPage): string | undefined {
  return (page.words[0] as SpeakerWord | undefined)?.speaker
}

/** Style + brand to draw the captions with at time `t`, after the speaker's look is applied. */
export function captionLook(pages: readonly CaptionPage[], t: number, style: CaptionStyle, brand: BrandKit, plan: SpeakerCaptionPlan | undefined): { style: CaptionStyle; brand: BrandKit } {
  if (!plan) return { style, brand }
  const found = findPage(pages, t)
  const name = found ? pageSpeaker(found.page) : undefined
  const look = name ? plan.looks[name] : undefined
  if (!look) return { style, brand }
  const s = look.style ?? style
  if (!look.color) return { style: s, brand }
  return { style: s, brand: plan.target === 'active' ? { ...brand, activeColor: look.color } : { ...brand, textColor: look.color } }
}

/** Font families any speaker style needs (for the export worker's font loading). */
export function speakerFontFamilies(plan: SpeakerCaptionPlan | undefined): string[] {
  if (!plan) return []
  return [...new Set(Object.values(plan.looks).flatMap((l) => (l.style ? [l.style.font.family] : [])))]
}

/**
 * Multicam shot list for an edit, or undefined when multicam is off or has nothing to switch
 * between (no face seats and no second camera).
 */
export function buildMulticamPlan(p: { speakers?: Partial<SpeakerSettings> | null }, words: readonly SpeakerWord[], duration: number): MulticamPlan | undefined {
  const s = speakersOf(p)
  const mc = s.multicam
  if (!mc.enabled) return undefined
  const names = speakerNames(words)
  if (names.length < 1 || (!mc.seats.length && !mc.camB)) return undefined
  const shots = buildShots(speakerTurns(words), { minShot: mc.minShot, duration })
  const resolved: CamShot[] = shots.map((sh) => {
    const prof = sh.speaker ? s.profiles[sh.speaker] : undefined
    const idx = sh.speaker ? names.indexOf(sh.speaker) : -1
    // Defaults: speakers take seats left to right in order of appearance; with a second camera,
    // the second speaker is on camera B.
    const cam: 0 | 1 = mc.camB ? (prof?.cam ?? (idx === 1 ? 1 : 0)) : 0
    const seatIdx = prof?.seat === undefined ? (idx >= 0 && idx < mc.seats.length ? idx : null) : prof.seat
    const seat = cam === 0 && seatIdx != null ? mc.seats[seatIdx] : undefined
    return { start: sh.start, end: sh.end, cam, speaker: sh.speaker, focus: seat ? { x: seat.x, y: seat.y } : null }
  })
  const camB = mc.camB && resolved.some((r) => r.cam === 1) ? { assetId: mc.camB.assetId, offset: mc.camB.offset, width: mc.camB.width, height: mc.camB.height, duration: mc.camB.duration } : undefined
  if (!camB && !resolved.some((r) => r.focus)) return undefined
  return { shots: resolved, transition: mc.transition, zoom: mc.zoom, camB }
}
