/**
 * Templates: one-click full looks per creator niche. A template bundles a caption style, brand
 * overrides (colours, size, position, platform safe zone), overlays (progress bar, hook title),
 * AI motion (auto-zoom), auto SFX and a background music bed. Everything is plain JSON so a
 * template can be saved locally and shared as a `*.octemplate.json` file.
 */
import type { ProgressBarOverlay, TitleOverlay } from '../captions/overlays'
import type { SafeZoneId } from '../captions/types'
import type { BedId } from '../audio/settings'

export type TemplateNiche =
  | 'podcast'
  | 'gaming'
  | 'fitness'
  | 'education'
  | 'news'
  | 'vlog'
  | 'motivational'
  | 'comedy'
  | 'indic'
  | 'product'
  | 'interview'
  | 'faceless'

export const NICHES: readonly TemplateNiche[] = [
  'podcast',
  'gaming',
  'fitness',
  'education',
  'news',
  'vlog',
  'motivational',
  'comedy',
  'indic',
  'product',
  'interview',
  'faceless',
]

/** Brand overrides a template sets (null = use the style's own colour/font). */
export interface TemplateBrand {
  fontFamily: string | null
  textColor: string | null
  activeColor: string | null
  emphasisColor: string | null
  /** Vertical centre of the caption block, 0 (top) .. 1 (bottom). */
  positionY: number
  scale: number
  safeZone: SafeZoneId
}

export interface TemplateLook {
  styleId: string
  brand: TemplateBrand
  progress: ProgressBarOverlay
  /** Hook title card look. The text comes from the project (or the transcript's best hook). */
  title: Omit<TitleOverlay, 'text'>
  zoom: { enabled: boolean; intensity: number }
  sfx: { enabled: boolean; volume: number }
  music: { enabled: boolean; bed: BedId; volumeDb: number; duck: boolean }
  /** Silence / filler cutting switches (the cut list itself is rebuilt by the Cuts panel). */
  cuts: { silences: boolean; fillers: boolean }
}

export interface Template {
  id: string
  /** Display name. Built-ins are localised through `tpl.<id>` keys; saved ones keep the user's name. */
  name: string
  niche: TemplateNiche | 'custom'
  /** Short English description (built-ins show a translated one). */
  tagline: string
  tags: readonly string[]
  /** Sample caption shown in the animated gallery thumbnail. */
  sample: string
  /** Backdrop hue of the thumbnail. */
  hue: number
  look: TemplateLook
  builtin: boolean
  savedAt?: number
}

export const TEMPLATE_KIND = 'opencaptions/template'
export const TEMPLATE_VERSION = 1
