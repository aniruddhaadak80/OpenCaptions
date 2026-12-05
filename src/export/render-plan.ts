import type { CaptionPage, TimeRange } from '../engine/types'
import { editedToSourceTime, keptDuration, sourceToEditedTime } from '../engine/cutlist'
import type { BrandKit, CaptionStyle, WordMeta } from '../captions/types'
import { drawCaptions } from '../render/captions'
import { drawOverlays } from '../render/overlays'
import type { Overlays } from '../captions/overlays'
import { drawVideoFrame, type Reframe } from '../render/frame'
import { drawSubline } from '../ai/subline'
import type { SubCue } from '../ai/translate'
import { reframeAt, type FxPlan } from '../ai/fx'
import { drawBroll, type BrollFrameSource } from '../broll/render'
import type { Broll } from '../broll/types'
import { drawAiLabel } from '../dub/label'
import type { CaptionBeats } from '../beat/sync'
import { captionLook, type SpeakerCaptionPlan } from '../speakers/plan'
import { multicamAt, type MulticamPlan } from '../speakers/shots'
import type { StickerArt } from '../stickers/art'

/** Everything needed to render the final video, independent of the UI. */
export interface RenderPlan {
  width: number
  height: number
  fps: number
  /** Source ranges to keep, in order. */
  kept: TimeRange[]
  pages: CaptionPage[]
  style: CaptionStyle
  brand: BrandKit
  meta: Record<string, WordMeta>
  reframe: Reframe
  language?: string
  /** Burn captions in (false = clean reframed/trimmed video). */
  captions: boolean
  /** Bilingual second line (AI translation), drawn under the captions. */
  subtitles?: SubCue[]
  /** Captions only, on a transparent background (overlay export). */
  transparent?: boolean
  /** Stickers, progress bar and title card, drawn over the captions. */
  overlays?: Overlays
  /** AI motion: auto-zoom punch-ins and the face-tracking crop path. */
  fx?: FxPlan
  /** B-roll clips with media (placeholders are dropped), drawn over the video under the captions. */
  broll?: Broll
  /** Disclosure burned into every frame when the audio carries an AI dub ("AI dubbed"). */
  aiLabel?: string
  /** Beat sync: source-time beats the caption words pop and pulse on. */
  beats?: CaptionBeats
  /** Per-speaker caption colours / styles. */
  speakers?: SpeakerCaptionPlan
  /** Podcast multicam: shot list (face crops in a wide shot and/or a second camera). */
  multicam?: MulticamPlan
  /** Draw keyword emoji with the bundled Noto animations. */
  animatedEmoji?: boolean
  /** Lottie JSON for every animated sticker / emoji the render uses, by key (`noto:…`, `lottie:…`). */
  lottie?: Record<string, string>
}

/** A decoded frame of the second camera (camera B). */
export interface CamFrame {
  image: CanvasImageSource
  width: number
  height: number
}

/**
 * The video frame and reframe for source time `t`: multicam picks the camera and the speaker's
 * crop, then auto-zoom (and, without multicam, face tracking) is applied on top. Shared by the
 * preview and the exporter.
 */
export function videoForFrame(
  plan: Pick<RenderPlan, 'reframe' | 'fx' | 'multicam' | 'width' | 'height'>,
  t: number,
  video: CanvasImageSource | null,
  srcW: number,
  srcH: number,
  camB?: CamFrame | null,
): { image: CanvasImageSource | null; w: number; h: number; reframe: Reframe; cam: 0 | 1 } {
  if (!plan.multicam) return { image: video, w: srcW, h: srcH, reframe: reframeAt(plan.reframe, plan.fx, t, srcW, srcH, plan.width, plan.height), cam: 0 }
  const mf = multicamAt(plan.multicam, plan.reframe, t, srcW, srcH, plan.width, plan.height, camB ?? undefined)
  const useB = mf.cam === 1 && !!camB
  const w = useB ? camB!.width : srcW
  const h = useB ? camB!.height : srcH
  // Multicam owns the framing: keep auto-zoom punch-ins, drop the single-face tracking path.
  const fx = plan.fx ? { ...plan.fx, track: null } : undefined
  return { image: useB ? camB!.image : video, w, h, reframe: reframeAt(mf.reframe, fx, t, w, h, plan.width, plan.height), cam: useB ? 1 : 0 }
}

export function planDuration(plan: RenderPlan): number {
  return keptDuration(plan.kept)
}

export function frameCount(plan: RenderPlan): number {
  return Math.max(1, Math.round(planDuration(plan) * plan.fps))
}

/** Source time shown at output frame `i`. */
export function sourceTimeForFrame(plan: RenderPlan, i: number): number {
  return editedToSourceTime(i / plan.fps, plan.kept)
}

/** Source time of every output frame, in order (monotonic within each kept range). */
export function frameTimes(plan: RenderPlan): number[] {
  const n = frameCount(plan)
  const out = new Array<number>(n)
  for (let i = 0; i < n; i++) out[i] = sourceTimeForFrame(plan, i)
  return out
}

/** Render one composed frame (video + captions). */
export function composeFrame(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  plan: RenderPlan,
  video: CanvasImageSource | null,
  srcW: number,
  srcH: number,
  sourceTime: number,
  broll?: BrollFrameSource | null,
  camB?: CamFrame | null,
  art?: StickerArt | null,
): void {
  if (plan.transparent) ctx.clearRect(0, 0, plan.width, plan.height)
  else {
    const v = videoForFrame(plan, sourceTime, video, srcW, srcH, camB)
    drawVideoFrame(ctx, v.image, v.w, v.h, plan.width, plan.height, v.reframe)
    if (plan.broll?.clips.length && broll)
      drawBroll(ctx, { broll: plan.broll, frames: broll, time: sourceTime, kept: plan.kept, width: plan.width, height: plan.height, video: v.image, srcW: v.w, srcH: v.h, reframe: v.reframe })
  }
  if (plan.captions) {
    const look = captionLook(plan.pages, sourceTime, plan.style, plan.brand, plan.speakers)
    drawCaptions(ctx, {
      pages: plan.pages,
      time: sourceTime,
      style: look.style,
      brand: look.brand,
      meta: plan.meta,
      width: plan.width,
      height: plan.height,
      language: plan.language,
      beats: plan.beats,
      animatedEmoji: plan.animatedEmoji,
      art,
    })
    if (plan.subtitles?.length)
      drawSubline(ctx, { cues: plan.subtitles, time: sourceTime, style: plan.style, brand: plan.brand, width: plan.width, height: plan.height })
    if (plan.overlays) {
      const total = planDuration(plan)
      const edited = sourceToEditedTime(sourceTime, plan.kept) ?? 0
      drawOverlays(ctx, {
        overlays: plan.overlays,
        time: sourceTime,
        progress: total > 0 ? edited / total : 0,
        style: plan.style,
        brand: plan.brand,
        width: plan.width,
        height: plan.height,
        art,
      })
    }
  }
  if (plan.aiLabel && !plan.transparent) drawAiLabel(ctx, plan.aiLabel, plan.width, plan.height)
}

/**
 * Concatenate the kept ranges of each channel, with 4 ms fades at every join to avoid clicks.
 */
export function spliceAudio(channels: Float32Array[], sampleRate: number, kept: readonly TimeRange[]): Float32Array[] {
  const fade = Math.round(sampleRate * 0.004)
  return channels.map((ch) => {
    const total = kept.reduce((s, r) => s + Math.max(0, Math.round(r.end * sampleRate) - Math.round(r.start * sampleRate)), 0)
    const out = new Float32Array(total)
    let o = 0
    for (const r of kept) {
      const a = Math.max(0, Math.round(r.start * sampleRate))
      const b = Math.min(ch.length, Math.round(r.end * sampleRate))
      if (b <= a) continue
      out.set(ch.subarray(a, b), o)
      const len = b - a
      for (let i = 0; i < Math.min(fade, len); i++) {
        const g = i / fade
        out[o + i] *= g
        out[o + len - 1 - i] *= g
      }
      o += len
    }
    return o === out.length ? out : out.subarray(0, o)
  })
}
