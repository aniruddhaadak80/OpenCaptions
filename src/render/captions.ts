import { regroupWords } from '../engine/regroup'
import type { CaptionPage, Word } from '../engine/types'
import { emojiFor } from '../captions/emoji'
import { EMOJI_STACK, fontString } from './font-stack'
import { isKeyword } from '../captions/keywords'
import type { BrandKit, CaptionStyle, WordMeta } from '../captions/types'
import { safeArea } from './frame'

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

export interface CaptionRenderInput {
  pages: readonly CaptionPage[]
  /** Source-media time in seconds. */
  time: number
  style: CaptionStyle
  brand: BrandKit
  meta?: Readonly<Record<string, WordMeta>>
  width: number
  height: number
  language?: string
  /**
   * Draw entrance animations as finished (used for the paused preview, so a page that
   * starts exactly at the playhead is not shown at alpha 0).
   */
  settled?: boolean
}

// ── easing ──────────────────────────────────────────────────────────────
export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x)
export const easeOutCubic = (x: number) => 1 - Math.pow(1 - clamp01(x), 3)
export const easeOutBack = (x: number) => {
  const c1 = 1.70158
  const c3 = c1 + 1
  const t = clamp01(x)
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2)
}
const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/** Group words into caption pages using the style's line rules. */
export function buildPages(words: readonly Word[], style: CaptionStyle, language?: string): CaptionPage[] {
  return regroupWords(words, {
    maxWordsPerLine: style.layout.maxWordsPerLine,
    maxCharsPerLine: style.layout.maxCharsPerLine,
    linesPerPage: style.layout.linesPerPage,
    maxLineDurationSec: style.layout.maxWordsPerLine === 1 ? 1.2 : 3,
    language,
  })
}

/** Page visible at time t (held briefly over short gaps to avoid flicker). */
export function findPage(pages: readonly CaptionPage[], t: number): { page: CaptionPage; index: number } | null {
  let lo = 0
  let hi = pages.length - 1
  let idx = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (pages[mid].start <= t) {
      idx = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  if (idx < 0) return null
  const page = pages[idx]
  const next = pages[idx + 1]
  const hold = next ? Math.min(0.35, Math.max(0, next.start - page.end)) : 0.35
  if (t < page.end + hold) return { page, index: idx }
  return null
}

function displayText(w: Word, style: CaptionStyle): string {
  const t = w.text.trim()
  return style.font.uppercase ? t.toLocaleUpperCase() : t
}

const NO_SPACE_LANGS = new Set(['zh', 'ja', 'th', 'lo', 'my', 'km', 'yue', 'bo'])

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.arcTo(x + w, y, x + w, y + h, rr)
  ctx.arcTo(x + w, y + h, x, y + h, rr)
  ctx.arcTo(x, y + h, x, y, rr)
  ctx.arcTo(x, y, x + w, y, rr)
  ctx.closePath()
}

interface Placed {
  word: Word
  text: string
  x: number // left
  y: number // middle
  w: number
  index: number
}

/**
 * Draw the caption state for time `t` onto the context. Pure function of its input, so
 * the live preview and the exporter render identical frames.
 */
export function drawCaptions(ctx: Ctx, input: CaptionRenderInput): void {
  const { style, brand, width: W, height: H, time: t } = input
  const found = findPage(input.pages, t)
  if (!found) return
  const { page, index: pageIndex } = found
  const meta = input.meta ?? {}

  const family = brand.fontFamily ?? style.font.family
  let size = style.font.size * Math.min(W, H) * brand.scale
  const area = safeArea(brand.safeZone, W, H)
  const maxWidth = area.w * 0.94
  const tracking = style.font.tracking ?? 0
  const spaced = !NO_SPACE_LANGS.has((input.language ?? '').split('-')[0])

  ctx.save()
  const setFont = (px: number) => {
    ctx.font = fontString(family, style.font.weight, px, style.font.italic)
    if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D).letterSpacing = `${(tracking * px).toFixed(2)}px`
  }
  setFont(size)

  const reserve = Math.max(1, style.animation.activeScale ?? 1)
  // Measure lines and shrink the page if its widest line overflows.
  const lines = page.lines.length ? page.lines : [page.words]
  const measure = () =>
    lines.map((line) => {
      // Reserve room for the active-word scale so growing words never collide.
      const ws = line.map((w) => ctx.measureText(displayText(w, style)).width * reserve)
      const gap = spaced ? size * 0.28 : size * 0.04
      return { ws, gap, total: ws.reduce((s, x) => s + x, 0) + gap * Math.max(0, line.length - 1) }
    })
  let metrics = measure()
  const widest = Math.max(...metrics.map((m) => m.total))
  if (widest > maxWidth) {
    size *= Math.max(0.45, maxWidth / widest)
    setFont(size)
    metrics = measure()
  }

  const lineH = size * style.layout.lineHeight
  const blockH = lineH * lines.length
  const cx = area.x + area.w / 2
  const minY = area.y + blockH / 2 + size * 0.6
  const maxY = area.y + area.h - blockH / 2
  const cy = Math.min(Math.max(brand.positionY * H, minY), Math.max(minY, maxY))

  // Lay out every word.
  const placed: Placed[] = []
  let k = 0
  lines.forEach((line, li) => {
    const m = metrics[li]
    let x = cx - m.total / 2
    const y = cy - blockH / 2 + lineH * (li + 0.5)
    line.forEach((w, wi) => {
      const tw = m.ws[wi] / reserve
      placed.push({ word: w, text: displayText(w, style), x: x + (m.ws[wi] - tw) / 2, y, w: tw, index: k++ })
      x += m.ws[wi] + m.gap
    })
  })
  if (!placed.length) {
    ctx.restore()
    return
  }

  // Active word = last word that has started.
  let active = -1
  for (const p of placed) if (p.word.start <= t) active = p.index

  // ── page transform ──
  const age = input.settled ? 10 : t - page.start
  const enter = clamp01(age / 0.2)
  let pageScale = 1
  let pageAlpha = 1
  let pageDy = 0
  switch (style.animation.page) {
    case 'pop':
      pageScale = lerp(0.8, 1, easeOutBack(enter))
      pageAlpha = clamp01(age / 0.08)
      break
    case 'zoom':
      pageScale = lerp(1.35, 1, easeOutCubic(enter))
      pageAlpha = clamp01(age / 0.1)
      break
    case 'slide':
      pageDy = (1 - easeOutCubic(enter)) * size * 0.6
      pageAlpha = easeOutCubic(enter)
      break
    case 'fade':
      pageAlpha = clamp01(age / 0.15)
      break
  }
  ctx.globalAlpha = pageAlpha
  ctx.translate(cx, cy + pageDy)
  if (style.tilt) ctx.rotate(((pageIndex % 2 === 0 ? 1 : -1) * style.tilt * Math.PI) / 180)
  ctx.scale(pageScale, pageScale)
  ctx.translate(-cx, -cy)

  const colors = {
    text: brand.textColor ?? style.colors.text,
    active: brand.activeColor ?? style.colors.active,
    emphasis: brand.emphasisColor ?? style.colors.emphasis,
  }
  const past = brand.textColor ? colors.text : (style.colors.past ?? colors.text)
  const future = brand.textColor ? colors.text : (style.colors.future ?? colors.text)
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'center'
  ctx.lineJoin = 'round'
  ctx.miterLimit = 2

  // ── background plate ──
  if (style.colors.plate) {
    const maxW = Math.max(...metrics.map((m) => m.total))
    const padX = size * 0.5
    const padY = size * 0.3
    ctx.fillStyle = style.colors.plate
    roundRect(ctx, cx - maxW / 2 - padX, cy - blockH / 2 - padY, maxW + padX * 2, blockH + padY * 2, size * 0.45)
    ctx.fill()
  }

  const emphasized = (w: Word) => meta[w.id]?.emphasis ?? (style.emphasis && isKeyword(w.text))
  const anim = style.animation.word

  // ── moving highlight (box / underline) ──
  if ((anim === 'box' || anim === 'underline') && active >= 0) {
    const cur = placed[active]
    const prev = active > 0 ? placed[active - 1] : null
    const since = input.settled ? 10 : t - cur.word.start
    const k2 = prev && prev.y === cur.y ? easeOutCubic(since / 0.12) : 1
    const bx = prev && prev.y === cur.y ? lerp(prev.x, cur.x, k2) : cur.x
    const bw = prev && prev.y === cur.y ? lerp(prev.w, cur.w, k2) : cur.w
    ctx.fillStyle = anim === 'box' ? (style.colors.box ?? colors.active) : colors.active
    if (anim === 'box') {
      const padX = size * 0.16
      const padY = size * 0.1
      const pop = prev && prev.y === cur.y ? 1 : lerp(0.85, 1, easeOutBack(since / 0.15))
      const h = size * 1.05 + padY * 2
      const w = (bw + padX * 2) * pop
      roundRect(ctx, bx + bw / 2 - w / 2, cur.y - (h * pop) / 2, w, h * pop, size * 0.22)
      ctx.fill()
    } else {
      const h = Math.max(3, size * 0.09)
      roundRect(ctx, bx, cur.y + size * 0.55, bw, h, h / 2)
      ctx.fill()
    }
  }

  // ── words ──
  const strokeW = (style.colors.strokeWidth ?? 0) * size
  const shadow = style.colors.shadow
  for (const p of placed) {
    const isActive = p.index === active
    const isPast = p.index < active
    const isFuture = p.index > active
    const rawSince = t - p.word.start
    const sinceStart = input.settled && style.animation.word !== 'sweep' ? Math.max(rawSince, 10) : rawSince
    if (anim === 'reveal' && isFuture) continue

    let color = isActive ? colors.active : isPast ? past : future
    let scale = 1
    let dy = 0
    let alpha = 1
    const emph = emphasized(p.word)
    if (emph) color = colors.emphasis
    if (isActive) {
      const as = style.animation.activeScale ?? 1
      if (anim === 'pop') scale *= lerp(0.88, as, easeOutBack(sinceStart / 0.16))
      else if (anim === 'bounce') {
        const kb = clamp01(sinceStart / 0.28)
        dy = -Math.sin(Math.PI * kb) * size * 0.2
        scale *= lerp(1, as, easeOutCubic(sinceStart / 0.12))
      } else if (anim === 'glow') scale *= lerp(1, as, easeOutCubic(sinceStart / 0.15))
      if (anim === 'box') color = style.colors.boxText ?? colors.text
    }
    if (anim === 'reveal' && isActive) {
      const kr = easeOutCubic(sinceStart / 0.18)
      alpha = kr
      dy += (1 - kr) * size * 0.35
    }

    ctx.save()
    ctx.globalAlpha = pageAlpha * alpha
    ctx.translate(p.x + p.w / 2, p.y + dy)
    if (scale !== 1) ctx.scale(scale, scale)

    // Stroke + shadow pass.
    if (shadow) {
      ctx.shadowColor = shadow.color
      ctx.shadowBlur = shadow.blur * size
      ctx.shadowOffsetY = shadow.offsetY * size
    }
    if (strokeW > 0 && style.colors.stroke) {
      ctx.strokeStyle = style.colors.stroke
      ctx.lineWidth = strokeW * 2
      ctx.strokeText(p.text, 0, 0)
      ctx.shadowColor = 'transparent'
    }
    if (anim === 'glow' && isActive) {
      ctx.shadowColor = colors.active
      ctx.shadowBlur = size * 0.55
      ctx.shadowOffsetY = 0
      ctx.fillStyle = colors.active
      ctx.fillText(p.text, 0, 0)
    }

    if (anim === 'sweep' && (isActive || isFuture) && !emph) {
      // Base colour, then the spoken portion clipped on top.
      ctx.fillStyle = future
      ctx.fillText(p.text, 0, 0)
      ctx.shadowColor = 'transparent'
      if (isActive) {
        const dur = Math.max(0.05, p.word.end - p.word.start)
        const f = clamp01(sinceStart / dur)
        ctx.save()
        ctx.beginPath()
        ctx.rect(-p.w / 2 - size, -size, (p.w + size) * f + size * (f > 0 ? 0.5 : 0), size * 2)
        ctx.clip()
        ctx.fillStyle = colors.active
        ctx.fillText(p.text, 0, 0)
        ctx.restore()
      }
    } else {
      ctx.fillStyle = color
      ctx.fillText(p.text, 0, 0)
    }
    ctx.restore()
  }

  // ── emoji ──
  if (active >= 0) {
    let emoji: string | null = null
    let from = 0
    for (let i = active; i >= 0; i--) {
      const w = placed[i].word
      const m = meta[w.id]?.emoji
      const e = m === '' ? null : (m ?? (style.emoji ? emojiFor(w.text) : null))
      if (e) {
        emoji = e
        from = w.start
        break
      }
    }
    if (emoji) {
      const ke = input.settled ? 1 : (t - from) / 0.22
      const s = easeOutBack(ke)
      const eSize = size * 1.15
      ctx.save()
      ctx.globalAlpha = pageAlpha * clamp01(ke * 3)
      ctx.font = `${Math.round(eSize)}px ${EMOJI_STACK}`
      ctx.letterSpacing = '0px'
      ctx.translate(cx, cy - blockH / 2 - eSize * 0.7)
      ctx.rotate((1 - clamp01(ke)) * -0.4)
      ctx.scale(s, s)
      ctx.textBaseline = 'middle'
      ctx.textAlign = 'center'
      ctx.fillText(emoji, 0, 0)
      ctx.restore()
    }
  }

  ctx.restore()
}
