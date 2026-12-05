/** Canvas helpers for live captions: the translation line under the animated captions. */
import { fontString } from '../captions/fonts'
import { isRtl } from '../engine/languages'
import type { CaptionBounds } from '../render/captions'

type Ctx = CanvasRenderingContext2D

/** Wrap `text` into at most `maxLines` lines no wider than `maxW`. */
export function wrapText(ctx: Pick<Ctx, 'measureText'>, text: string, maxW: number, maxLines = 2): string[] {
  const words = text.split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let line = ''
  for (const w of words) {
    const next = line ? `${line} ${w}` : w
    if (line && ctx.measureText(next).width > maxW) {
      lines.push(line)
      line = w
    } else line = next
  }
  if (line) lines.push(line)
  // Keep the newest words when it does not fit.
  return lines.slice(-maxLines)
}

/** The translation as a clean subtitle line under (or, low on screen, above) the caption block. */
export function drawTranslation(ctx: Ctx, text: string, bounds: CaptionBounds | null, W: number, H: number, positionY: number, language: string): void {
  const size = Math.max(14, Math.min(W, H) * 0.042)
  ctx.save()
  ctx.font = fontString('Geist Variable', 600, size)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.direction = isRtl(language) ? 'rtl' : 'ltr'
  const lines = wrapText(ctx, text, W * 0.86)
  const lh = size * 1.3
  const blockH = lines.length * lh
  const below = positionY < 0.78
  let y: number
  if (bounds) y = below ? bounds.y + bounds.h + size * 0.8 : bounds.y - size * 0.8 - blockH
  else y = H * positionY - blockH / 2
  y = Math.max(size * 0.5, Math.min(H - blockH - size * 0.5, y))
  ctx.lineJoin = 'round'
  ctx.lineWidth = size * 0.22
  ctx.strokeStyle = 'rgba(0,0,0,0.85)'
  ctx.fillStyle = '#ffffff'
  lines.forEach((l, i) => {
    const ly = y + lh * (i + 0.5)
    ctx.strokeText(l, W / 2, ly)
    ctx.fillText(l, W / 2, ly)
  })
  ctx.restore()
}

