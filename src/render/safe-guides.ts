import type { SafeZoneId } from '../captions/types'
import { roundRect } from './captions'
import { safeOutline, zoneGeometry, type Rect } from './safe-zones'

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

/**
 * Preview-only guide: tints what the platform UI covers (pixel insets at 1080×1920, scaled),
 * sketches that UI (top tabs, the right-hand action rail, the bottom username/caption block),
 * outlines the safe area and, when given, the face boxes Auto-place keeps captions off.
 * Never drawn into exports (src/export does not import this module).
 */
export function drawSafeGuides(ctx: Ctx, zone: SafeZoneId, W: number, H: number, opts: { faces?: readonly Rect[]; label?: string } = {}): void {
  const g = zoneGeometry(zone, W, H)
  if (!g) return
  const u = Math.min(W, H)
  const outline = safeOutline(g)
  const path = () => {
    ctx.beginPath()
    outline.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
    ctx.closePath()
  }
  ctx.save()
  // Covered area = the frame minus the safe outline.
  ctx.fillStyle = 'rgba(236,72,153,0.2)'
  ctx.beginPath()
  ctx.rect(0, 0, W, H)
  outline.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
  ctx.closePath()
  ctx.fill('evenodd')

  ctx.fillStyle = 'rgba(255,255,255,0.55)'
  // Top tabs.
  const tabW = u * 0.13
  const tabH = u * 0.018
  const ty = g.safe.y * 0.5
  for (let i = -1; i <= 1; i++) {
    roundRect(ctx, W / 2 + i * tabW * 1.25 - tabW / 2, ty - tabH / 2, tabW, tabH, tabH / 2)
    ctx.fill()
  }
  // Right action rail, in the column (TikTok) or the right inset.
  const railLeft = g.column ? g.column.x : g.safe.x + g.safe.w
  const railX = railLeft + (W - railLeft) / 2
  const r = Math.min(u * 0.042, (W - railLeft) * 0.32)
  const railBottom = g.safe.y + g.safe.h - r * 1.6
  const railTop = g.column ? g.column.y : g.safe.y + g.safe.h * 0.45
  const n = Math.max(1, Math.min(5, Math.floor((railBottom - railTop) / (r * 3.1)) + 1))
  for (let i = 0; i < n; i++) {
    const y = railBottom - i * r * 3.1
    ctx.beginPath()
    ctx.arc(railX, y, r, 0, Math.PI * 2)
    ctx.globalAlpha = 0.5
    ctx.fill()
    ctx.globalAlpha = 1
    roundRect(ctx, railX - r * 0.6, y + r * 1.25, r * 1.2, r * 0.32, r * 0.16)
    ctx.fill()
  }
  // Bottom: avatar + username + caption lines.
  const bx = g.safe.x
  const by = g.safe.y + g.safe.h + u * 0.05
  ctx.beginPath()
  ctx.arc(bx + u * 0.03, by, u * 0.03, 0, Math.PI * 2)
  ctx.fill()
  roundRect(ctx, bx + u * 0.075, by - u * 0.012, u * 0.24, u * 0.024, u * 0.012)
  ctx.fill()
  for (let i = 0; i < 2; i++) {
    roundRect(ctx, bx, by + u * 0.055 + i * u * 0.04, W * (0.62 - i * 0.18), u * 0.022, u * 0.011)
    ctx.fill()
  }

  // Faces (Auto-place keeps captions off them).
  if (opts.faces?.length) {
    ctx.strokeStyle = 'rgba(56,189,248,0.95)'
    ctx.lineWidth = Math.max(2, u * 0.004)
    ctx.setLineDash([6, 5])
    for (const f of opts.faces) {
      roundRect(ctx, f.x, f.y, f.w, f.h, Math.min(f.w, f.h) * 0.2)
      ctx.stroke()
    }
  }

  // Safe outline.
  ctx.strokeStyle = 'rgba(250,204,21,0.95)'
  ctx.setLineDash([8, 6])
  ctx.lineWidth = Math.max(2, u * 0.003)
  path()
  ctx.stroke()
  ctx.setLineDash([])

  // Platform label on a dark chip (readable on any video).
  const text = opts.label ?? g.label
  const fs = Math.round(u * 0.03)
  ctx.font = `600 ${fs}px system-ui, sans-serif`
  if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D).letterSpacing = '0px'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  const tw = ctx.measureText(text).width
  ctx.fillStyle = 'rgba(0,0,0,0.65)'
  roundRect(ctx, g.safe.x + 4, g.safe.y + 4, tw + fs * 0.8, fs * 1.5, fs * 0.4)
  ctx.fill()
  ctx.fillStyle = '#FACC15'
  ctx.fillText(text, g.safe.x + 4 + fs * 0.4, g.safe.y + 4 + fs * 0.25)
  ctx.restore()
}

/** Thin guide lines shown while dragging captions: snaps to the frame / safe-area centre. */
export function drawSnapGuides(ctx: Ctx, W: number, H: number, opts: { vertical: number | null; horizontal: number | null }): void {
  ctx.save()
  ctx.strokeStyle = 'rgba(56,189,248,0.95)'
  ctx.lineWidth = 2
  ctx.setLineDash([6, 4])
  if (opts.vertical != null) {
    ctx.beginPath()
    ctx.moveTo(opts.vertical, 0)
    ctx.lineTo(opts.vertical, H)
    ctx.stroke()
  }
  if (opts.horizontal != null) {
    ctx.beginPath()
    ctx.moveTo(0, opts.horizontal)
    ctx.lineTo(W, opts.horizontal)
    ctx.stroke()
  }
  ctx.restore()
}
