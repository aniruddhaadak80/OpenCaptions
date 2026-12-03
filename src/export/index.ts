import { remapTranscript, toASS, toJSON, toSRT, toVTT, type CaptionPage, type Transcript } from '../engine'
import { buildPages } from '../render/captions'
import { getPreset } from '../captions/presets'
import { outputSize } from '../render/frame'
import type { Project } from '../state/project'
import { captionWords, keptRanges, removedRanges } from '../timeline/edit'
import { exportWithFfmpeg } from './ffmpeg'
import type { RenderPlan } from './render-plan'
import { createFrameSource, decodeAudioFull } from './sources'
import { exportWithWebCodecs, pickVideoCodec, type ExportProgressFn } from './webcodecs'

export type { ExportProgress } from './webcodecs'

export interface ExportOptions {
  /** Length of the short side. */
  resolution: 720 | 1080
  fps: 24 | 30 | 60
  captions: boolean
  engine: 'auto' | 'webcodecs' | 'ffmpeg'
}

export const DEFAULT_EXPORT: ExportOptions = { resolution: 1080, fps: 30, captions: true, engine: 'auto' }

/** Derived edit data for a project (shared by preview and export). */
export function deriveEdit(p: Project) {
  const duration = p.media?.duration ?? 0
  const removed = removedRanges(p.words, p.autoCuts)
  const kept = keptRanges(removed, duration)
  const style = getPreset(p.styleId)
  const pages = buildPages(captionWords(p.words, removed), style, p.language ?? undefined)
  return { removed, kept, style, pages }
}

export function buildPlan(p: Project, opts: ExportOptions): RenderPlan {
  if (!p.media) throw new Error('No video loaded')
  const { kept, style, pages } = deriveEdit(p)
  const { width, height } = outputSize(p.reframe.aspect, p.media.width, p.media.height, opts.resolution)
  return {
    width,
    height,
    fps: opts.fps,
    kept: kept.length ? kept : [{ start: 0, end: p.media.duration }],
    pages,
    style,
    brand: p.brand,
    meta: p.meta,
    reframe: p.reframe,
    language: p.language ?? undefined,
    captions: opts.captions,
    subtitles: p.subtitles,
  }
}

/** Which encoder `auto` will use in this browser. */
export async function detectEncoder(width = 1080, height = 1920, fps = 30): Promise<'webcodecs' | 'ffmpeg'> {
  return (await pickVideoCodec(width, height, fps)) ? 'webcodecs' : 'ffmpeg'
}

export async function exportVideo(
  p: Project,
  media: Blob,
  opts: ExportOptions,
  onProgress: ExportProgressFn,
  signal?: AbortSignal,
): Promise<{ blob: Blob; encoder: 'webcodecs' | 'ffmpeg' }> {
  onProgress({ phase: 'prepare', progress: 0 })
  const plan = buildPlan(p, opts)
  const source = await createFrameSource(media)
  try {
    const audio = await decodeAudioFull(media)
    let encoder: 'webcodecs' | 'ffmpeg' = opts.engine === 'ffmpeg' ? 'ffmpeg' : 'webcodecs'
    if (opts.engine === 'auto') encoder = await detectEncoder(plan.width, plan.height, plan.fps)
    const blob =
      encoder === 'webcodecs'
        ? await exportWithWebCodecs(plan, source, audio, onProgress, signal)
        : await exportWithFfmpeg(plan, source, audio, onProgress, signal)
    return { blob, encoder }
  } finally {
    source.dispose()
  }
}

// ── subtitle files ─────────────────────────────────────────────────────

/** Transcript of the edit (cut words removed, times shifted to the edited timeline). */
export function editedTranscript(p: Project): { transcript: Transcript; pages: CaptionPage[] } {
  const { kept, removed, style } = deriveEdit(p)
  const duration = p.media?.duration ?? Math.max(0, ...p.words.map((w) => w.end))
  const base: Transcript = {
    language: p.language ?? 'en',
    words: captionWords(p.words, removed).map(({ id, text, start, end, confidence, isFiller }) => ({ id, text, start, end, confidence, isFiller })),
    durationSec: duration,
  }
  const transcript = kept.length ? remapTranscript(base, kept) : base
  return { transcript, pages: buildPages(transcript.words, style, transcript.language) }
}

export type SubtitleFormat = 'srt' | 'vtt' | 'ass' | 'json'

export function exportSubtitles(p: Project, format: SubtitleFormat): { text: string; mime: string } {
  const { transcript, pages } = editedTranscript(p)
  const style = getPreset(p.styleId)
  switch (format) {
    case 'srt':
      return { text: toSRT(pages), mime: 'application/x-subrip' }
    case 'vtt':
      return { text: toVTT(pages, { wordTimestamps: true }), mime: 'text/vtt' }
    case 'json':
      return { text: toJSON(transcript, pages), mime: 'application/json' }
    case 'ass': {
      const size = p.media ? outputSize(p.reframe.aspect, p.media.width, p.media.height, 1080) : { width: 1080, height: 1920 }
      const fontSize = Math.round(style.font.size * Math.min(size.width, size.height) * p.brand.scale)
      return {
        text: toASS(pages, {
          playResX: size.width,
          playResY: size.height,
          fontName: (p.brand.fontFamily ?? style.font.family).replace(/ Variable$/, ''),
          fontSize,
          highlightColor: toHex(p.brand.activeColor ?? style.colors.active),
          baseColor: toHex(p.brand.textColor ?? style.colors.text),
          outlineColor: toHex(style.colors.stroke ?? '#000000'),
          outline: Math.round((style.colors.strokeWidth ?? 0.05) * fontSize),
          uppercase: style.font.uppercase,
          marginV: Math.round((1 - p.brand.positionY) * size.height),
          karaoke: style.animation.word === 'sweep' ? 'kf' : 'k',
          title: p.name,
        }),
        mime: 'text/x-ssa',
      }
    }
  }
}

/** Best-effort conversion of CSS colours used by presets to #RRGGBB. */
function toHex(c: string): string {
  if (/^#[0-9a-f]{6}$/i.test(c)) return c
  const m = c.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i)
  if (m) return `#${[m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, '0')).join('')}`
  return '#FFFFFF'
}
