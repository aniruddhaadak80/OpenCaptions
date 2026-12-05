/**
 * Thumbnail generator (pure parts): frame quality scoring, crop and title layout, and the canvas
 * renderer. Frame sampling and face detection live in ./thumbnail-frames (DOM only).
 */
import { fontString } from '../render/font-stack'
import type { TimeRange } from '../engine/types'

export type ThumbLook = 'bold' | 'boxed' | 'news' | 'clean' | 'neon'
export const THUMB_LOOKS: readonly ThumbLook[] = ['bold', 'boxed', 'news', 'clean', 'neon']
export type ThumbPosition = 'top' | 'bottom'
export type ThumbFormat = 'landscape' | 'portrait'

export const THUMB_SIZES: Record<ThumbFormat, { width: number; height: number }> = {
  landscape: { width: 1280, height: 720 },
  portrait: { width: 1080, height: 1920 },
}

export interface FrameMetrics {
  /** Variance of the Laplacian on a 0..255 grey image (higher = sharper). */
  sharpness: number
  /** Mean luma 0..1. */
  brightness: number
  /** Luma standard deviation 0..1. */
  contrast: number
}

export interface FaceInfo {
  /** Largest face: centre (0..1) and height / frame height. */
  x: number
  y: number
  size: number
  score: number
  count: number
}

/** Sharpness, exposure and contrast of an RGBA image (any size; ~320 px wide is plenty). */
export function frameMetrics(rgba: Uint8ClampedArray, w: number, h: number): FrameMetrics {
  const n = w * h
  if (!n || rgba.length < n * 4) return { sharpness: 0, brightness: 0, contrast: 0 }
  const g = new Float32Array(n)
  let sum = 0
  for (let i = 0; i < n; i++) {
    const v = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2]
    g[i] = v
    sum += v
  }
  const mean = sum / n
  let varSum = 0
  for (let i = 0; i < n; i++) varSum += (g[i] - mean) ** 2
  let lapSum = 0
  let lapSq = 0
  let m = 0
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x
      const l = g[i - 1] + g[i + 1] + g[i - w] + g[i + w] - 4 * g[i]
      lapSum += l
      lapSq += l * l
      m++
    }
  }
  const lapMean = m ? lapSum / m : 0
  return {
    sharpness: m ? lapSq / m - lapMean * lapMean : 0,
    brightness: mean / 255,
    contrast: Math.sqrt(varSum / n) / 255,
  }
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

/**
 * 0..1 thumbnail score. Faces dominate when the video has any (a clear, large, centred face
 * sells a thumbnail); otherwise sharpness, exposure and contrast decide.
 */
export function scoreFrame(m: FrameMetrics, face: FaceInfo | null, faceSeen: boolean): number {
  const sharp = 1 - Math.exp(-m.sharpness / 250)
  const exposure = clamp01(1 - Math.abs(m.brightness - 0.5) * 2.2)
  const contrast = clamp01(m.contrast / 0.22)
  if (!faceSeen) return 0.55 * sharp + 0.25 * exposure + 0.2 * contrast
  let f = 0
  if (face) {
    const big = clamp01(face.size / 0.3)
    const centred = clamp01(1 - Math.hypot(face.x - 0.5, (face.y - 0.42) * 1.2) * 1.6)
    f = face.score * (0.6 * big + 0.4 * centred)
  }
  return 0.45 * f + 0.3 * sharp + 0.15 * exposure + 0.1 * contrast
}

/** `n` sample times spread over the kept parts of the video, away from the very start / end. */
export function sampleTimes(duration: number, kept: readonly TimeRange[], n = 16): number[] {
  if (!(duration > 0) || n < 1) return []
  const ranges = kept.length ? kept : [{ start: 0, end: duration }]
  const total = ranges.reduce((s, r) => s + (r.end - r.start), 0)
  if (total <= 0) return []
  const out: number[] = []
  for (let i = 0; i < n; i++) {
    let at = total * (0.05 + (0.9 * (i + 0.5)) / n)
    for (const r of ranges) {
      const len = r.end - r.start
      if (at <= len) {
        out.push(Math.round((r.start + at) * 1000) / 1000)
        break
      }
      at -= len
    }
  }
  return out
}

/** Source rectangle that covers the output aspect, centred on `focus` (0..1) where possible. */
export function coverCrop(srcW: number, srcH: number, dstW: number, dstH: number, focus = { x: 0.5, y: 0.45 }) {
  const dstRatio = dstW / dstH
  let sw = srcW
  let sh = srcW / dstRatio
  if (sh > srcH) {
    sh = srcH
    sw = srcH * dstRatio
  }
  const sx = Math.min(srcW - sw, Math.max(0, focus.x * srcW - sw / 2))
  const sy = Math.min(srcH - sh, Math.max(0, focus.y * srcH - sh / 2))
  return { sx, sy, sw, sh }
}

const NO_SPACE = /[\u3040-\u30ff\u3400-\u9fff\u0e00-\u0e7f]/

/** Greedy line wrap. Languages written without spaces wrap per character. */
export function wrapLines(text: string, maxWidth: number, measure: (s: string) => number): string[] {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (!clean) return []
  const spaced = !NO_SPACE.test(clean)
  const tokens = spaced ? clean.split(' ') : [...clean]
  const joiner = spaced ? ' ' : ''
  const lines: string[] = []
  let line = ''
  for (const tok of tokens) {
    const next = line ? line + joiner + tok : tok
    if (line && measure(next) > maxWidth) {
      lines.push(line)
      line = tok
    } else line = next
  }
  if (line) lines.push(line)
  return lines
}

/** Largest font size (px) at which `text` fits in `maxLines` lines of `maxWidth`. */
export function fitTitle(
  text: string,
  maxWidth: number,
  maxLines: number,
  measure: (s: string, size: number) => number,
  opts: { max: number; min: number },
): { size: number; lines: string[] } {
  let size = opts.max
  for (; size > opts.min; size = Math.floor(size * 0.92)) {
    const lines = wrapLines(text, maxWidth, (s) => measure(s, size))
    if (lines.length <= maxLines && lines.every((l) => measure(l, size) <= maxWidth)) return { size, lines }
  }
  const lines = wrapLines(text, maxWidth, (s) => measure(s, opts.min))
  return { size: opts.min, lines: lines.slice(0, maxLines) }
}

interface LookSpec {
  family: string
  weight: number
  upper: boolean
  fill: string
  stroke?: string
  box?: string
  glow?: string
}

export const LOOK_SPECS: Record<ThumbLook, LookSpec> = {
  bold: { family: 'Anton', weight: 400, upper: true, fill: '#FACC15', stroke: '#000000' },
  boxed: { family: 'Archivo Black', weight: 400, upper: true, fill: '#111111', box: '#FACC15' },
  news: { family: 'Anton', weight: 400, upper: true, fill: '#FFFFFF', box: '#DC2626' },
  clean: { family: 'Poppins', weight: 800, upper: false, fill: '#FFFFFF' },
  neon: { family: 'Bebas Neue', weight: 400, upper: true, fill: '#E0FFFF', glow: '#22D3EE' },
}

export interface ThumbnailInput {
  frame: CanvasImageSource | null
  frameW: number
  frameH: number
  width: number
  height: number
  title: string
  look: ThumbLook
  position: ThumbPosition
  /** Where to centre the crop (largest face), 0..1. */
  focus?: { x: number; y: number }
}

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

/** Render a thumbnail: cover-cropped frame, readability gradient and the hook title. */
export function drawThumbnail(ctx: Ctx, input: ThumbnailInput): void {
  const { width: W, height: H } = input
  ctx.save()
  ctx.fillStyle = '#0b0b0f'
  ctx.fillRect(0, 0, W, H)
  if (input.frame && input.frameW && input.frameH) {
    const c = coverCrop(input.frameW, input.frameH, W, H, input.focus)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(input.frame, c.sx, c.sy, c.sw, c.sh, 0, 0, W, H)
  }
  const spec = LOOK_SPECS[input.look]
  const title = spec.upper ? input.title.toLocaleUpperCase() : input.title
  if (!title.trim()) {
    ctx.restore()
    return
  }
  const top = input.position === 'top'
  // Readability gradient behind the text side.
  const grad = ctx.createLinearGradient(0, top ? 0 : H, 0, top ? H * 0.6 : H * 0.4)
  grad.addColorStop(0, 'rgba(0,0,0,0.72)')
  grad.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, W, H)

  const unit = Math.min(W, H)
  const portrait = H > W
  const maxWidth = W * (portrait ? 0.86 : 0.88)
  const measure = (s: string, size: number) => {
    ctx.font = fontString(spec.family, spec.weight, size)
    return ctx.measureText(s).width
  }
  const { size, lines } = fitTitle(title, maxWidth, 3, measure, { max: unit * (portrait ? 0.15 : 0.2), min: unit * 0.06 })
  ctx.font = fontString(spec.family, spec.weight, size)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const lineH = size * 1.12
  const block = lines.length * lineH
  const margin = H * (portrait ? 0.14 : 0.08)
  const y0 = top ? margin + lineH / 2 : H - margin - block + lineH / 2
  const cx = W / 2
  lines.forEach((line, i) => {
    const y = y0 + i * lineH
    const w = ctx.measureText(line).width
    if (spec.box) {
      const padX = size * 0.28
      const padY = size * 0.1
      ctx.fillStyle = spec.box
      ctx.beginPath()
      const x = cx - w / 2 - padX
      const r = size * 0.14
      const bw = w + padX * 2
      const bh = lineH - padY
      const by = y - bh / 2
      ctx.moveTo(x + r, by)
      ctx.arcTo(x + bw, by, x + bw, by + bh, r)
      ctx.arcTo(x + bw, by + bh, x, by + bh, r)
      ctx.arcTo(x, by + bh, x, by, r)
      ctx.arcTo(x, by, x + bw, by, r)
      ctx.closePath()
      ctx.fill()
    }
    if (spec.glow) {
      ctx.shadowColor = spec.glow
      ctx.shadowBlur = size * 0.35
    } else if (!spec.box) {
      ctx.shadowColor = 'rgba(0,0,0,0.65)'
      ctx.shadowBlur = size * 0.18
      ctx.shadowOffsetY = size * 0.05
    }
    if (spec.stroke) {
      ctx.lineJoin = 'round'
      ctx.lineWidth = size * 0.16
      ctx.strokeStyle = spec.stroke
      ctx.strokeText(line, cx, y)
    }
    ctx.fillStyle = spec.fill
    ctx.fillText(line, cx, y)
    ctx.shadowColor = 'transparent'
    ctx.shadowBlur = 0
    ctx.shadowOffsetY = 0
  })
  ctx.restore()
}
