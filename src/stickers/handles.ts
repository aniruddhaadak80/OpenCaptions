import type { Sticker } from '../captions/overlays'

/** Smallest and largest sticker size (fraction of the shorter frame side). */
export const MIN_STICKER = 0.04
export const MAX_STICKER = 0.6

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

export interface StickerBox {
  cx: number
  cy: number
  /** Half the side of the (square) selection box. */
  half: number
  /** Rotation in radians. */
  rot: number
}

/** Selection box of a sticker on a W×H canvas (ignores the entrance animation). */
export function stickerBox(s: Pick<Sticker, 'x' | 'y' | 'size' | 'rotate'>, W: number, H: number): StickerBox {
  const px = Math.max(8, s.size * Math.min(W, H))
  return { cx: s.x * W, cy: s.y * H, half: px * 0.6, rot: ((s.rotate ?? 0) * Math.PI) / 180 }
}

function rotated(b: StickerBox, x: number, y: number): { x: number; y: number } {
  const c = Math.cos(b.rot)
  const s = Math.sin(b.rot)
  return { x: b.cx + x * c - y * s, y: b.cy + x * s + y * c }
}

/** Where the scale (bottom-right corner) and rotate (above the top edge) handles sit. */
export function handlePoints(b: StickerBox): { scale: { x: number; y: number }; rotate: { x: number; y: number } } {
  return { scale: rotated(b, b.half, b.half), rotate: rotated(b, 0, -b.half - Math.max(16, b.half * 0.45)) }
}

/** Which handle of a selected sticker is under the point, if any. */
export function hitHandle(s: Sticker, W: number, H: number, px: number, py: number, radius: number): 'scale' | 'rotate' | null {
  const h = handlePoints(stickerBox(s, W, H))
  if (Math.hypot(px - h.scale.x, py - h.scale.y) <= radius) return 'scale'
  if (Math.hypot(px - h.rotate.x, py - h.rotate.y) <= radius) return 'rotate'
  return null
}

/** New size when the scale handle is dragged to (px, py): the corner follows the pointer. */
export function sizeFromPoint(s: Sticker, W: number, H: number, px: number, py: number): number {
  const d = Math.hypot(px - s.x * W, py - s.y * H)
  // corner distance = half * √2 = size * min(W, H) * 0.6 * √2
  const size = d / (0.6 * Math.SQRT2 * Math.min(W, H))
  return Math.min(MAX_STICKER, Math.max(MIN_STICKER, size))
}

/** New rotation (degrees, -180..180) when the rotate handle is dragged; snaps to 15° steps within 4°. */
export function rotationFromPoint(s: Sticker, W: number, H: number, px: number, py: number): number {
  let deg = (Math.atan2(py - s.y * H, px - s.x * W) * 180) / Math.PI + 90
  if (deg > 180) deg -= 360
  const snap = Math.round(deg / 15) * 15
  if (Math.abs(deg - snap) < 4) deg = snap
  return Math.round(deg * 10) / 10
}

/** Editor-only outline and handles around the selected sticker (never exported). */
export function drawStickerGuides(ctx: Ctx, s: Sticker, W: number, H: number): void {
  const b = stickerBox(s, W, H)
  const h = handlePoints(b)
  const unit = Math.min(W, H)
  const r = Math.max(6, unit * 0.014)
  ctx.save()
  ctx.lineWidth = Math.max(1.5, unit * 0.003)
  ctx.strokeStyle = '#FACC15'
  ctx.setLineDash([unit * 0.012, unit * 0.008])
  ctx.translate(b.cx, b.cy)
  ctx.rotate(b.rot)
  ctx.strokeRect(-b.half, -b.half, b.half * 2, b.half * 2)
  ctx.setLineDash([])
  ctx.beginPath()
  ctx.moveTo(0, -b.half)
  ctx.lineTo(0, -b.half - Math.max(16, b.half * 0.45) + r)
  ctx.stroke()
  ctx.restore()
  ctx.save()
  for (const p of [h.scale, h.rotate]) {
    ctx.beginPath()
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2)
    ctx.fillStyle = '#FACC15'
    ctx.fill()
    ctx.lineWidth = Math.max(1.5, unit * 0.003)
    ctx.strokeStyle = '#111111'
    ctx.stroke()
  }
  ctx.restore()
}
