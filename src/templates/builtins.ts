/**
 * Built-in templates: a full, tested look for each creator niche. Each one only references
 * built-in styles, the synthesised music beds and the bundled SFX, so applying one downloads
 * nothing and the export matches the preview.
 */
import { DEFAULT_OVERLAYS } from '../captions/overlays'
import type { Template, TemplateLook } from './types'

type LookPatch = {
  styleId: string
  brand?: Partial<TemplateLook['brand']>
  progress?: Partial<TemplateLook['progress']>
  title?: Partial<TemplateLook['title']>
  zoom?: Partial<TemplateLook['zoom']>
  sfx?: Partial<TemplateLook['sfx']>
  music?: Partial<TemplateLook['music']>
  cuts?: Partial<TemplateLook['cuts']>
}

/** A complete look from a partial description (everything not mentioned is off / neutral). */
export function makeLook(p: LookPatch): TemplateLook {
  return {
    styleId: p.styleId,
    brand: {
      fontFamily: null,
      textColor: null,
      activeColor: null,
      emphasisColor: null,
      positionY: 0.7,
      scale: 1,
      safeZone: 'tiktok',
      ...p.brand,
    },
    progress: { ...DEFAULT_OVERLAYS.progress, ...p.progress },
    title: { ...(({ text: _t, ...rest }) => rest)(DEFAULT_OVERLAYS.title), duration: 3, ...p.title },
    zoom: { enabled: false, intensity: 0.5, ...p.zoom },
    sfx: { enabled: false, volume: 0.6, ...p.sfx },
    music: { enabled: false, bed: 'lofi', volumeDb: -20, duck: true, ...p.music },
    cuts: { silences: true, fillers: true, ...p.cuts },
  }
}

const tpl = (t: Omit<Template, 'builtin'>): Template => ({ ...t, builtin: true })

export const BUILTIN_TEMPLATES: readonly Template[] = [
  tpl({
    id: 'podcast-clip',
    name: 'Podcast clip',
    niche: 'podcast',
    tagline: 'Rounded plate, slow punch-ins, lo-fi bed under the talk',
    tags: ['podcast', 'talking head', 'clip', 'conversation', 'lofi'],
    sample: 'This changes everything',
    hue: 20,
    look: makeLook({
      styleId: 'podcast',
      brand: { positionY: 0.72, safeZone: 'reels' },
      progress: { enabled: true, position: 'bottom', color: '#FB923C' },
      zoom: { enabled: true, intensity: 0.35 },
      music: { enabled: true, bed: 'lofi', volumeDb: -26 },
    }),
  }),
  tpl({
    id: 'gaming-hype',
    name: 'Gaming hype',
    niche: 'gaming',
    tagline: 'Arcade captions, hard zooms, whooshes and an upbeat bed',
    tags: ['gaming', 'stream', 'twitch', 'highlight', 'arcade', 'hype'],
    sample: 'No way he hit that',
    hue: 280,
    look: makeLook({
      styleId: 'arcade',
      brand: { positionY: 0.62, scale: 1.1, safeZone: 'tiktok' },
      title: { enabled: true, look: 'pill', color: '#0B0B0F', background: '#22D3EE', y: 0.16 },
      zoom: { enabled: true, intensity: 0.85 },
      sfx: { enabled: true, volume: 0.7 },
      music: { enabled: true, bed: 'upbeat', volumeDb: -22 },
    }),
  }),
  tpl({
    id: 'fitness-punch',
    name: 'Fitness punch',
    niche: 'fitness',
    tagline: 'Heavy caps, red accents, punchy zooms on every rep cue',
    tags: ['fitness', 'gym', 'workout', 'coach', 'sport', 'energy'],
    sample: 'Three more reps',
    hue: 0,
    look: makeLook({
      styleId: 'punch',
      brand: { activeColor: '#FF3B3B', positionY: 0.66, scale: 1.05, safeZone: 'tiktok' },
      progress: { enabled: true, position: 'bottom', color: '#FF3B3B' },
      zoom: { enabled: true, intensity: 0.7 },
      sfx: { enabled: true, volume: 0.6 },
      music: { enabled: true, bed: 'upbeat', volumeDb: -18 },
    }),
  }),
  tpl({
    id: 'edu-explainer',
    name: 'Explainer',
    niche: 'education',
    tagline: 'Highlighted keywords, gentle zooms, calm ambient bed',
    tags: ['education', 'teacher', 'tutorial', 'explainer', 'study', 'learn'],
    sample: 'Here is the key idea',
    hue: 200,
    look: makeLook({
      styleId: 'highlight',
      brand: { positionY: 0.72, safeZone: 'shorts' },
      progress: { enabled: true, position: 'top', color: '#60A5FA' },
      zoom: { enabled: true, intensity: 0.3 },
      music: { enabled: true, bed: 'ambient', volumeDb: -28 },
    }),
  }),
  tpl({
    id: 'news-brief',
    name: 'News brief',
    niche: 'news',
    tagline: 'Headline boxes, a breaking-news banner, no music',
    tags: ['news', 'update', 'breaking', 'headline', 'report', 'commentary'],
    sample: 'Breaking update today',
    hue: 350,
    look: makeLook({
      styleId: 'headline',
      brand: { positionY: 0.74, safeZone: 'reels' },
      progress: { enabled: true, position: 'top', color: '#EF4444' },
      title: { enabled: true, look: 'banner', color: '#FFFFFF', background: '#DC2626', y: 0.14, duration: 4 },
      zoom: { enabled: true, intensity: 0.2 },
      cuts: { silences: true, fillers: true },
    }),
  }),
  tpl({
    id: 'vlog-dreamy',
    name: 'Daily vlog',
    niche: 'vlog',
    tagline: 'Soft dreamy captions and a lo-fi bed, no hard cuts',
    tags: ['vlog', 'travel', 'day in my life', 'lifestyle', 'aesthetic', 'lofi'],
    sample: 'A slow Sunday morning',
    hue: 300,
    look: makeLook({
      styleId: 'dreamy',
      brand: { positionY: 0.7, safeZone: 'reels' },
      zoom: { enabled: true, intensity: 0.25 },
      music: { enabled: true, bed: 'lofi', volumeDb: -18 },
      cuts: { silences: true, fillers: false },
    }),
  }),
  tpl({
    id: 'motivation-cinema',
    name: 'Motivation',
    niche: 'motivational',
    tagline: 'Cinematic captions, slow hook push-ins, ambient swell',
    tags: ['motivation', 'mindset', 'quotes', 'inspiration', 'cinematic', 'speech'],
    sample: 'You are not done yet',
    hue: 30,
    look: makeLook({
      styleId: 'cinema',
      brand: { positionY: 0.6, scale: 1.1, safeZone: 'tiktok' },
      zoom: { enabled: true, intensity: 0.6 },
      sfx: { enabled: true, volume: 0.4 },
      music: { enabled: true, bed: 'ambient', volumeDb: -16 },
    }),
  }),
  tpl({
    id: 'comedy-shake',
    name: 'Comedy',
    niche: 'comedy',
    tagline: 'Shaky comic captions, big zooms on punchlines, pops',
    tags: ['comedy', 'funny', 'skit', 'meme', 'reaction', 'standup'],
    sample: 'Wait for it',
    hue: 50,
    look: makeLook({
      styleId: 'comic-shake',
      brand: { positionY: 0.64, scale: 1.1, safeZone: 'tiktok' },
      zoom: { enabled: true, intensity: 0.9 },
      sfx: { enabled: true, volume: 0.8 },
      cuts: { silences: true, fillers: true },
    }),
  }),
  tpl({
    id: 'bangla-creator',
    name: 'Bangla creator',
    niche: 'indic',
    tagline: 'Boxed karaoke tuned for Bengali script, lo-fi bed',
    tags: ['bengali', 'bangla', 'বাংলা', 'kolkata', 'indian', 'regional', 'karaoke'],
    sample: 'এটা সব বদলে দেবে',
    hue: 160,
    look: makeLook({
      styleId: 'karaoke-box',
      brand: { positionY: 0.7, scale: 1.05, safeZone: 'reels' },
      progress: { enabled: true, position: 'bottom', color: '#34D399' },
      zoom: { enabled: true, intensity: 0.45 },
      sfx: { enabled: true, volume: 0.5 },
      music: { enabled: true, bed: 'lofi', volumeDb: -22 },
    }),
  }),
  tpl({
    id: 'hindi-creator',
    name: 'Hindi creator',
    niche: 'indic',
    tagline: 'Bold boxed words for Devanagari, punchy and upbeat',
    tags: ['hindi', 'हिन्दी', 'hinglish', 'desi', 'indian', 'regional', 'bold'],
    sample: 'ये सब बदल देगा',
    hue: 30,
    look: makeLook({
      styleId: 'hormozi-box',
      brand: { positionY: 0.68, safeZone: 'reels' },
      title: { enabled: true, look: 'pill', color: '#111111', background: '#FACC15', y: 0.16 },
      zoom: { enabled: true, intensity: 0.55 },
      sfx: { enabled: true, volume: 0.6 },
      music: { enabled: true, bed: 'upbeat', volumeDb: -22 },
    }),
  }),
  tpl({
    id: 'product-demo',
    name: 'Product demo',
    niche: 'product',
    tagline: 'Clean pills, punch-ins on features, upbeat bed',
    tags: ['product', 'demo', 'saas', 'app', 'launch', 'startup', 'review'],
    sample: 'Ship it in one click',
    hue: 260,
    look: makeLook({
      styleId: 'ali-pill',
      brand: { positionY: 0.76, safeZone: 'reels' },
      progress: { enabled: true, position: 'bottom', color: '#A78BFA' },
      title: { enabled: true, look: 'pill', color: '#FFFFFF', background: '#7C3AED', y: 0.15 },
      zoom: { enabled: true, intensity: 0.5 },
      sfx: { enabled: true, volume: 0.45 },
      music: { enabled: true, bed: 'upbeat', volumeDb: -24 },
    }),
  }),
  tpl({
    id: 'interview-lower-third',
    name: 'Interview',
    niche: 'interview',
    tagline: 'Broadcast lower third, subtle motion, no music',
    tags: ['interview', 'guest', 'q&a', 'broadcast', 'documentary', 'lower third'],
    sample: 'So how did it start',
    hue: 210,
    look: makeLook({
      styleId: 'lower-third',
      brand: { positionY: 0.82, safeZone: 'none' },
      zoom: { enabled: true, intensity: 0.15 },
      cuts: { silences: true, fillers: false },
    }),
  }),
  tpl({
    id: 'faceless-story',
    name: 'Faceless story',
    niche: 'faceless',
    tagline: 'Big centred karaoke over B-roll, ambient bed, no face zoom',
    tags: ['faceless', 'story', 'reddit', 'voiceover', 'narration', 'facts', 'karaoke'],
    sample: 'Nobody knew the truth',
    hue: 140,
    look: makeLook({
      styleId: 'aurora',
      brand: { positionY: 0.5, scale: 1.15, safeZone: 'tiktok' },
      progress: { enabled: true, position: 'bottom', color: '#2DD4BF' },
      sfx: { enabled: true, volume: 0.5 },
      music: { enabled: true, bed: 'ambient', volumeDb: -16 },
    }),
  }),
]

export function getBuiltinTemplate(id: string): Template | undefined {
  return BUILTIN_TEMPLATES.find((t) => t.id === id)
}
