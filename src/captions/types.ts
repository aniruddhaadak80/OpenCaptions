/** How the currently spoken word is animated. */
export type WordAnimation =
  | 'none'
  | 'pop' // active word scales up with an overshoot
  | 'bounce' // active word hops up
  | 'box' // a rounded highlight box glides behind the active word
  | 'sweep' // colour fills each word left-to-right as it is spoken (karaoke)
  | 'reveal' // words appear one by one, rising in
  | 'glow' // active word lights up with a neon glow
  | 'underline' // a bar slides under the active word

/** How a whole caption page enters. */
export type PageAnimation = 'none' | 'pop' | 'slide' | 'fade' | 'zoom'

export interface CaptionShadow {
  color: string
  blur: number // fraction of font size
  offsetY: number // fraction of font size
}

export interface CaptionStyle {
  id: string
  name: string
  /** Short description shown in the gallery. */
  tagline: string
  font: {
    family: string
    weight: number
    /** Font size as a fraction of min(frameWidth, frameHeight). */
    size: number
    uppercase: boolean
    italic?: boolean
    /** Letter spacing in em. */
    tracking?: number
  }
  layout: {
    maxWordsPerLine: number
    maxCharsPerLine: number
    linesPerPage: number
    lineHeight: number
  }
  colors: {
    text: string
    /** Colour of the word being spoken. */
    active: string
    /** Colour of auto/user emphasised keywords. */
    emphasis: string
    /** Colour of words already spoken on the page (defaults to text). */
    past?: string
    /** Colour of words not yet spoken (reveal-less styles). Defaults to text. */
    future?: string
    stroke?: string
    /** Stroke width as a fraction of font size. */
    strokeWidth?: number
    shadow?: CaptionShadow
    /** Highlight box behind the active word (`box` animation). */
    box?: string
    /** Text colour of the word sitting on the highlight box. */
    boxText?: string
    /** Background plate behind the whole page. */
    plate?: string
  }
  animation: {
    word: WordAnimation
    page: PageAnimation
    /** Scale applied to the active word (1 = none). */
    activeScale?: number
  }
  /** Insert emoji above keywords that map to one. */
  emoji: boolean
  /** Auto-emphasise keywords (numbers, long content words). */
  emphasis: boolean
  /** Rotate each page slightly for a hand-made feel. */
  tilt?: number
}

/** Global, per-project overrides layered on top of a style. */
export interface BrandKit {
  /** Overrides the style's font family when set. */
  fontFamily: string | null
  textColor: string | null
  activeColor: string | null
  emphasisColor: string | null
  /** Vertical centre of the caption block, 0 (top) .. 1 (bottom). */
  positionY: number
  /** Font size multiplier. */
  scale: number
  /** Platform UI to keep captions clear of. */
  safeZone: SafeZoneId
  /** Show a guide overlay for the safe zone in the preview. */
  showSafeZone: boolean
}

export type SafeZoneId = 'none' | 'tiktok' | 'reels' | 'shorts'

/** Per-word overrides chosen by the user in the transcript editor. */
export interface WordMeta {
  emphasis?: boolean
  /** Emoji to pop above this word, or "" to suppress the automatic one. */
  emoji?: string
}

export const DEFAULT_BRAND: BrandKit = {
  fontFamily: null,
  textColor: null,
  activeColor: null,
  emphasisColor: null,
  positionY: 0.7,
  scale: 1,
  safeZone: 'tiktok',
  showSafeZone: false,
}
