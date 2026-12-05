/** Per-project layers drawn over the video next to the captions: stickers, a progress bar and a title card. */
import type { LottieAsset } from '../stickers/lottie-file'

export type StickerAnimation = 'pop' | 'bounce' | 'float' | 'spin' | 'pulse' | 'wiggle'

export interface Sticker {
  id: string
  /** An emoji (or a short label). */
  content: string
  /** Centre, as a fraction of the frame. */
  x: number
  y: number
  /** Height as a fraction of min(frameWidth, frameHeight). */
  size: number
  /** Source-time window in seconds. `end` null = until the end of the video. */
  start: number
  end: number | null
  animation: StickerAnimation
  /** Rotation in degrees. */
  rotate?: number
  /**
   * Animated art drawn instead of the `content` glyph: `noto:<code>` (bundled Noto animated
   * emoji) or `lottie:<id>` (an imported Lottie file in `Overlays.lottie`). `content` stays the
   * fallback shown while the animation loads and the label in lists.
   */
  lottie?: string
  /** Lottie playback speed (default 1). */
  speed?: number
  /** Loop the Lottie animation (default true); otherwise it holds its last frame. */
  loop?: boolean
  /** Mirror horizontally. */
  flip?: boolean
}

/** Keyword emoji above the captions: follow the caption style, or force on / off. */
export type AutoEmojiMode = 'style' | 'on' | 'off'

export interface ProgressBarOverlay {
  enabled: boolean
  position: 'top' | 'bottom'
  color: string
  /** Track behind the bar (empty = none). */
  track: string
  /** Bar thickness as a fraction of the frame height. */
  thickness: number
}

export interface TitleOverlay {
  enabled: boolean
  text: string
  /** pill = rounded badge, banner = full-width band, outline = big outlined text. */
  look: 'pill' | 'banner' | 'outline'
  /** Vertical centre, 0 (top) .. 1 (bottom). */
  y: number
  color: string
  background: string
  /** Show only for the first N seconds (0 = the whole video). */
  duration: number
}

export interface Overlays {
  stickers: Sticker[]
  progress: ProgressBarOverlay
  title: TitleOverlay
  /** Imported Lottie files used by stickers (`lottie:<id>`). */
  lottie: LottieAsset[]
  /** Keyword emoji over the captions (per word: transcript editor → emoji). */
  autoEmoji: AutoEmojiMode
  /** Draw keyword emoji with the bundled Noto animations where one exists. */
  animatedEmoji: boolean
}

export const STICKER_ANIMATIONS: readonly StickerAnimation[] = ['pop', 'bounce', 'float', 'spin', 'pulse', 'wiggle']

export const STICKER_PALETTE = ['🔥', '💰', '🚀', '🤯', '😂', '❤️', '✅', '❌', '💡', '👀', '🎯', '💯', '⚡', '🏆', '👉', '👇', '⭐', '✨', '📈', '🙌', '😱', '🎉', '💀', '🫶']

export const DEFAULT_OVERLAYS: Overlays = {
  stickers: [],
  progress: { enabled: false, position: 'bottom', color: '#FACC15', track: 'rgba(255,255,255,0.25)', thickness: 0.008 },
  title: { enabled: false, text: '', look: 'pill', y: 0.16, color: '#111111', background: '#FACC15', duration: 0 },
  lottie: [],
  autoEmoji: 'style',
  animatedEmoji: false,
}

/** Project overlays with defaults filled in (older projects have none). */
export function resolveOverlays(o: Partial<Overlays> | null | undefined): Overlays {
  return {
    stickers: o?.stickers ?? [],
    progress: { ...DEFAULT_OVERLAYS.progress, ...o?.progress },
    title: { ...DEFAULT_OVERLAYS.title, ...o?.title },
    lottie: o?.lottie ?? [],
    autoEmoji: o?.autoEmoji === 'on' || o?.autoEmoji === 'off' ? o.autoEmoji : 'style',
    animatedEmoji: o?.animatedEmoji === true,
  }
}

/** Whether keyword emoji show above the captions for a style. */
export function emojiEnabled(o: Partial<Overlays> | null | undefined, styleEmoji: boolean): boolean {
  const mode = o?.autoEmoji ?? 'style'
  return mode === 'on' ? true : mode === 'off' ? false : styleEmoji
}

export function hasOverlays(o: Partial<Overlays> | null | undefined): boolean {
  if (!o) return false
  return !!(o.stickers?.length || o.progress?.enabled || (o.title?.enabled && o.title.text.trim()))
}
