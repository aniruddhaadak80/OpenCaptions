/**
 * Platform safe zones (where TikTok / Reels / Shorts draw their own UI over a vertical video) and
 * caption auto-placement. Pure geometry, no DOM.
 *
 * Insets are in pixels at 1080×1920 and scale with the output size: x by width/1080, y by
 * height/1920. They follow the platforms' published *ads* safe-zone guidance, which is the
 * conservative choice for organic posts too.
 */
import type { SafeZoneId } from '../captions/types'

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface ZoneSpec {
  /** Short label drawn on the guide. */
  label: string
  top: number
  bottom: number
  left: number
  right: number
  /** Extra right-hand column (TikTok's like/comment/share rail): `width` px from `fromY` down. */
  column?: { width: number; fromY: number }
}

export const REF_W = 1080
export const REF_H = 1920

/** Pixel insets at 1080×1920. */
export const PLATFORM_ZONES: Record<Exclude<SafeZoneId, 'none'>, ZoneSpec> = {
  tiktok: { label: 'TikTok', top: 240, bottom: 660, left: 120, right: 120, column: { width: 300, fromY: 840 } },
  reels: { label: 'Reels', top: 269, bottom: 672, left: 65, right: 65 },
  shorts: { label: 'Shorts', top: 288, bottom: 672, left: 48, right: 192 },
  // Fits all three: the strictest edge of each.
  universal: { label: 'All platforms', top: 288, bottom: 672, left: 120, right: 192, column: { width: 300, fromY: 840 } },
}

export const PLATFORM_IDS = ['tiktok', 'reels', 'shorts', 'universal'] as const satisfies readonly SafeZoneId[]

/** Zones only apply to portrait frames. */
export const zoneApplies = (zone: SafeZoneId, W: number, H: number) => zone !== 'none' && H > W && W > 0

export interface ZoneGeometry {
  /** The clear area (ignoring the right column). */
  safe: Rect
  /** Areas the platform UI covers, in output pixels. */
  blocked: Rect[]
  /** Right column, when the platform has one. */
  column: Rect | null
  label: string
}

/** Zone rectangles scaled to a W×H output. Null when the zone does not apply. */
export function zoneGeometry(zone: SafeZoneId, W: number, H: number): ZoneGeometry | null {
  if (!zoneApplies(zone, W, H)) return null
  const z = PLATFORM_ZONES[zone as Exclude<SafeZoneId, 'none'>]
  const sx = W / REF_W
  const sy = H / REF_H
  const top = z.top * sy
  const bottom = z.bottom * sy
  const left = z.left * sx
  const right = z.right * sx
  const safe = { x: left, y: top, w: W - left - right, h: H - top - bottom }
  const blocked: Rect[] = [
    { x: 0, y: 0, w: W, h: top },
    { x: 0, y: H - bottom, w: W, h: bottom },
    { x: 0, y: top, w: left, h: H - top - bottom },
    { x: W - right, y: top, w: right, h: H - top - bottom },
  ]
  let column: Rect | null = null
  if (z.column) {
    const cw = z.column.width * sx
    const cy = Math.max(top, z.column.fromY * sy)
    column = { x: W - cw, y: cy, w: cw, h: Math.max(0, H - bottom - cy) }
    if (column.h > 0) blocked.push(column)
  }
  return { safe, blocked, column, label: z.label }
}

/** Safe outline as a polygon (clockwise), with the column notch when there is one. */
export function safeOutline(g: ZoneGeometry): { x: number; y: number }[] {
  const { x, y, w, h } = g.safe
  const c = g.column
  if (!c || c.h <= 0 || c.x >= x + w) return [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }]
  return [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: c.y },
    { x: c.x, y: c.y },
    { x: c.x, y: y + h },
    { x, y: y + h },
  ]
}

export function overlap(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  return w > 0 && h > 0 ? w * h : 0
}

export function intersect(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  const w = Math.min(a.x + a.w, b.x + b.w) - x
  const h = Math.min(a.y + a.h, b.y + b.h) - y
  return w > 0 && h > 0 ? { x, y, w, h } : null
}

/** Share of `r` under the platform UI (0 = fully clear, 1 = fully covered). */
export function blockedShare(r: Rect, g: ZoneGeometry): number {
  const area = Math.max(1e-6, r.w * r.h)
  let clear = overlap(r, g.safe)
  const notch = g.column ? intersect(g.safe, g.column) : null
  if (notch) clear -= overlap(r, notch)
  const share = 1 - clear / area
  // Snap float noise so a fully clear box reports exactly 0.
  return share < 1e-6 ? 0 : Math.min(1, share)
}

/** A face box seen during part of the video; `weight` is the share of time it is there (0..1). */
export interface FaceBox extends Rect {
  weight: number
}

export interface PlaceInput {
  /** Size of the caption (or title) block in output pixels. */
  box: { w: number; h: number }
  /** Current centre, output pixels. */
  current: { x: number; y: number }
  W: number
  H: number
  zone: SafeZoneId
  faces?: readonly FaceBox[]
  /** Other blocks to keep clear of (e.g. the captions, when placing the title). */
  avoid?: readonly Rect[]
  /** Breathing room around the block, px (default 2% of the short side). */
  margin?: number
  /** Keep within this vertical band (fractions of H), e.g. the renderer's clamp range. */
  minY?: number
  maxY?: number
  /** Only move vertically, keeping this centre x (e.g. the title card, which is always centred). */
  fixedX?: number
}

export interface Placement {
  /** New centre (output pixels). */
  x: number
  y: number
  /** Scale factor to apply to the block so it fits beside the right column (≤ 1). */
  scale: number
  /** Share of the block still under platform UI after placement. */
  blocked: number
  /** Weighted share of the block over faces after placement. */
  onFace: number
  moved: boolean
}

/**
 * Pick the position closest to the current one that keeps the block out of the platform UI and,
 * as far as possible, off faces. Scans candidate centres on a grid inside the safe area.
 */
export function autoPlace(input: PlaceInput): Placement {
  const { W, H, current } = input
  const margin = input.margin ?? Math.min(W, H) * 0.02
  const g = zoneGeometry(input.zone, W, H)
  const safe = g?.safe ?? { x: W * 0.05, y: H * 0.05, w: W * 0.9, h: H * 0.9 }
  const faces = input.faces ?? []
  const avoid = input.avoid ?? []
  const faceCost = (r: Rect) => faces.reduce((acc, f) => acc + (overlap(r, f) / Math.max(1e-6, Math.min(r.w * r.h, f.w * f.h))) * f.weight, 0)
  const avoidCost = (r: Rect) => avoid.reduce((acc, a) => acc + overlap(r, a) / Math.max(1e-6, r.w * r.h), 0)
  const fullW = input.box.w + margin * 2
  const fullH = input.box.h + margin * 2
  // Candidate sizes: as is (or shrunk to the clear width), and shrunk to fit beside the right column.
  const scales = new Set<number>([Math.min(1, Math.max(0.6, safe.w / fullW))])
  if (g?.column) {
    const beside = (g.column.x - safe.x) / fullW
    if (beside < 1 && beside >= 0.6) scales.add(beside)
  }
  type Best = { x: number; y: number; scale: number; blocked: number; onFace: number; total: number; lo: number; hi: number; bw: number; bh: number }
  let best: Best | null = null
  const evaluate = (scale: number, bw: number, bh: number, cx: number, cy: number, lo: number, hi: number) => {
    const r: Rect = { x: cx - bw / 2, y: cy - bh / 2, w: bw, h: bh }
    const blocked = g ? blockedShare(r, g) : 0
    const onFace = faceCost(r)
    const dist = Math.hypot((cx - current.x) / W, (cy - current.y) / H)
    const total = blocked * 100 + avoidCost(r) * 60 + onFace * 25 + dist * 4 + (1 - scale) * 12
    if (!best || total < best.total - 1e-9) best = { x: cx, y: cy, scale, blocked, onFace, total, lo, hi, bw, bh }
  }
  const steps = 48
  for (const scale of scales) {
    const bw = fullW * scale
    const bh = fullH * scale
    const minCy = Math.max(safe.y + bh / 2, (input.minY ?? 0) * H + bh / 2)
    const maxCy = Math.min(safe.y + safe.h - bh / 2, (input.maxY ?? 1) * H - bh / 2)
    const lo = Math.min(minCy, maxCy)
    const hi = Math.max(minCy, maxCy)
    // Horizontal candidates: centred in the safe area, centred beside the column, and the current x.
    const xs = new Set<number>(
      input.fixedX != null ? [input.fixedX] : [safe.x + safe.w / 2, Math.min(Math.max(current.x, safe.x + bw / 2), Math.max(safe.x + bw / 2, safe.x + safe.w - bw / 2))],
    )
    if (g?.column && input.fixedX == null) xs.add(Math.max(safe.x + bw / 2, safe.x + (g.column.x - safe.x) / 2))
    if (scale === 1) evaluate(1, bw, bh, input.fixedX ?? current.x, current.y, lo, hi)
    for (const cx of xs) for (let k = 0; k <= steps; k++) evaluate(scale, bw, bh, cx, lo + ((hi - lo) * k) / steps, lo, hi)
  }
  const b = best as unknown as Best
  // Refine around the winner.
  for (let d = -1; d <= 1; d += 0.125) evaluate(b.scale, b.bw, b.bh, b.x, Math.min(b.hi, Math.max(b.lo, b.y + (d * (b.hi - b.lo)) / steps)), b.lo, b.hi)
  const r = best as unknown as Best
  const moved = Math.abs(r.x - current.x) > 0.5 || Math.abs(r.y - current.y) > 0.5 || r.scale < 1
  return { x: r.x, y: r.y, scale: r.scale, blocked: r.blocked, onFace: r.onFace, moved }
}

/**
 * Where a box given in normalised *source* coordinates (centre x/y, width/height as fractions of
 * the source) lands in the W×H output, for a frame drawn by drawVideoFrame with reframe `r`.
 */
export function sourceBoxToOutput(
  box: { x: number; y: number; w: number; h: number },
  r: { fit: 'fill' | 'blur'; x: number; y: number; zoom: number },
  srcW: number,
  srcH: number,
  W: number,
  H: number,
): Rect | null {
  if (!srcW || !srcH || !W || !H) return null
  let s: number
  let dx: number
  let dy: number
  if (r.fit === 'blur') {
    s = Math.min(W / srcW, H / srcH) * r.zoom
    const dw = srcW * s
    const dh = srcH * s
    dx = dw > W ? (W - dw) * r.x : (W - dw) / 2
    dy = dh > H ? (H - dh) * r.y : (H - dh) / 2
  } else {
    s = Math.max(W / srcW, H / srcH) * r.zoom
    dx = (W - srcW * s) * r.x
    dy = (H - srcH * s) * r.y
  }
  const w = box.w * srcW * s
  const h = box.h * srcH * s
  const out = { x: dx + box.x * srcW * s - w / 2, y: dy + box.y * srcH * s - h / 2, w, h }
  return intersect(out, { x: 0, y: 0, w: W, h: H })
}

/**
 * Merge many per-sample face boxes into a few weighted boxes (a coarse grid of their centres),
 * so placement cost stays cheap on long videos.
 */
export function clusterFaces(boxes: readonly Rect[], W: number, H: number, cells = 12): FaceBox[] {
  if (!boxes.length) return []
  const groups = new Map<string, { x0: number; y0: number; x1: number; y1: number; n: number }>()
  for (const b of boxes) {
    const k = `${Math.floor(((b.x + b.w / 2) / W) * cells)}:${Math.floor(((b.y + b.h / 2) / H) * cells)}`
    const g = groups.get(k)
    if (g) {
      g.x0 = Math.min(g.x0, b.x)
      g.y0 = Math.min(g.y0, b.y)
      g.x1 = Math.max(g.x1, b.x + b.w)
      g.y1 = Math.max(g.y1, b.y + b.h)
      g.n++
    } else groups.set(k, { x0: b.x, y0: b.y, x1: b.x + b.w, y1: b.y + b.h, n: 1 })
  }
  return [...groups.values()].map((g) => ({ x: g.x0, y: g.y0, w: g.x1 - g.x0, h: g.y1 - g.y0, weight: g.n / boxes.length }))
}
