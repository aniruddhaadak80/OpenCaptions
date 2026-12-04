import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { getPreset } from '../captions/presets'
import { DEFAULT_BRAND } from '../captions/types'
import { composeFrame, type RenderPlan } from '../export/render-plan'
import { buildPages } from './captions'
import { DEFAULT_REFRAME } from './frame'
import { drawSafeGuides } from './safe-guides'
import { autoPlace, blockedShare, clusterFaces, PLATFORM_ZONES, safeOutline, sourceBoxToOutput, zoneApplies, zoneGeometry } from './safe-zones'

describe('platform safe-zone geometry', () => {
  it('uses the published pixel insets at 1080×1920', () => {
    const tt = zoneGeometry('tiktok', 1080, 1920)!
    expect(tt.safe).toEqual({ x: 120, y: 240, w: 840, h: 1020 })
    expect(tt.column).toEqual({ x: 780, y: 840, w: 300, h: 420 })
    expect(zoneGeometry('reels', 1080, 1920)!.safe).toEqual({ x: 65, y: 269, w: 950, h: 979 })
    expect(zoneGeometry('shorts', 1080, 1920)!.safe).toEqual({ x: 48, y: 288, w: 840, h: 960 })
    const all = zoneGeometry('universal', 1080, 1920)!
    expect(all.safe).toEqual({ x: 120, y: 288, w: 768, h: 960 })
    expect(all.column).toEqual({ x: 780, y: 840, w: 300, h: 408 })
  })

  it('the universal box sits inside every platform box', () => {
    const u = zoneGeometry('universal', 1080, 1920)!.safe
    for (const id of ['tiktok', 'reels', 'shorts'] as const) {
      const s = zoneGeometry(id, 1080, 1920)!.safe
      expect(u.x).toBeGreaterThanOrEqual(s.x)
      expect(u.y).toBeGreaterThanOrEqual(s.y)
      expect(u.x + u.w).toBeLessThanOrEqual(s.x + s.w)
      expect(u.y + u.h).toBeLessThanOrEqual(s.y + s.h)
    }
    expect(PLATFORM_ZONES.universal.column).toEqual(PLATFORM_ZONES.tiktok.column)
  })

  it('scales the insets with the output size', () => {
    const g = zoneGeometry('tiktok', 720, 1280)!
    expect(g.safe.x).toBeCloseTo(80)
    expect(g.safe.y).toBeCloseTo(160)
    expect(g.safe.h).toBeCloseTo(1280 - 160 - 440)
    expect(g.column!.y).toBeCloseTo(560)
    expect(g.column!.w).toBeCloseTo(200)
    // 4:5 (1080×1350) is portrait too.
    expect(zoneGeometry('reels', 1080, 1350)!.safe.y).toBeCloseTo((269 * 1350) / 1920)
  })

  it('only applies to portrait frames and real platforms', () => {
    expect(zoneApplies('tiktok', 1920, 1080)).toBe(false)
    expect(zoneApplies('tiktok', 1080, 1080)).toBe(false)
    expect(zoneApplies('none', 1080, 1920)).toBe(false)
    expect(zoneGeometry('shorts', 1920, 1080)).toBeNull()
  })

  it('outlines the safe area with the right-column notch', () => {
    expect(safeOutline(zoneGeometry('reels', 1080, 1920)!)).toHaveLength(4)
    const pts = safeOutline(zoneGeometry('tiktok', 1080, 1920)!)
    expect(pts).toContainEqual({ x: 780, y: 840 })
    expect(pts).toContainEqual({ x: 780, y: 1260 })
  })

  it('measures how much of a box the platform UI covers', () => {
    const g = zoneGeometry('tiktok', 1080, 1920)!
    expect(blockedShare({ x: 300, y: 500, w: 400, h: 100 }, g)).toBe(0)
    expect(blockedShare({ x: 300, y: 0, w: 400, h: 100 }, g)).toBe(1) // in the top bar
    expect(blockedShare({ x: 300, y: 1200, w: 400, h: 120 }, g)).toBeCloseTo(0.5) // half under the bottom UI
    // Right half in the action column.
    expect(blockedShare({ x: 680, y: 1000, w: 200, h: 100 }, g)).toBeCloseTo(0.5)
  })
})

describe('autoPlace', () => {
  const box = { w: 700, h: 160 }

  it('moves a caption out of the bottom UI to the nearest clear spot', () => {
    const p = autoPlace({ box, current: { x: 540, y: 1500 }, W: 1080, H: 1920, zone: 'reels' })
    expect(p.moved).toBe(true)
    expect(p.blocked).toBe(0)
    expect(p.y + (box.h / 2 + 1080 * 0.02)).toBeLessThanOrEqual(1920 - 672 + 1)
    // Nearest clear spot: right at the bottom edge of the safe area, not somewhere random.
    expect(p.y).toBeGreaterThan(1050)
  })

  it('leaves a caption that is already clear where it is', () => {
    const p = autoPlace({ box, current: { x: 540, y: 900 }, W: 1080, H: 1920, zone: 'reels' })
    expect(p.moved).toBe(false)
    expect(p.blocked).toBe(0)
  })

  it('avoids the TikTok right column by going up, moving left or shrinking', () => {
    const p = autoPlace({ box: { w: 820, h: 140 }, current: { x: 540, y: 1150 }, W: 1080, H: 1920, zone: 'tiktok' })
    expect(p.blocked).toBe(0)
    const half = (820 * p.scale) / 2
    const right = p.x + half
    // Either clear of the column horizontally, or above it.
    expect(right <= 780 + 1 || p.y + (140 * p.scale) / 2 <= 840 + 1).toBe(true)
  })

  it('keeps captions off a face when there is room', () => {
    const face = { x: 340, y: 950, w: 400, h: 400, weight: 1 }
    const p = autoPlace({ box: { w: 600, h: 140 }, current: { x: 540, y: 1150 }, W: 1080, H: 1920, zone: 'reels', faces: [face] })
    expect(p.blocked).toBe(0)
    expect(p.onFace).toBe(0)
    const r = { x: p.x - 300, y: p.y - 70, w: 600, h: 140 }
    expect(r.y + r.h <= face.y || r.y >= face.y + face.h).toBe(true)
  })

  it('prefers staying clear of the UI over avoiding a face', () => {
    // A face filling the whole safe area: the caption may overlap it but never the UI.
    const face = { x: 0, y: 200, w: 1080, h: 1200, weight: 1 }
    const p = autoPlace({ box: { w: 600, h: 140 }, current: { x: 540, y: 1700 }, W: 1080, H: 1920, zone: 'shorts', faces: [face] })
    expect(p.blocked).toBe(0)
  })

  it('can move the title vertically only and keep it clear of the captions', () => {
    const captions = { x: 240, y: 1000, w: 600, h: 200 }
    const p = autoPlace({ box: { w: 500, h: 90 }, current: { x: 540, y: 240 }, W: 1080, H: 1920, zone: 'universal', fixedX: 500, avoid: [captions] })
    expect(p.x).toBe(500)
    expect(p.blocked).toBe(0)
    expect(p.y - 45).toBeGreaterThanOrEqual(288 - 1)
    expect(p.y + 45 <= captions.y || p.y - 45 >= captions.y + captions.h).toBe(true)
  })
})

describe('face boxes', () => {
  it('maps a source face to output pixels through the crop', () => {
    // 1920×1080 source cropped to 9:16, centred: visible source x 0.343..0.656.
    const r = sourceBoxToOutput({ x: 0.5, y: 0.5, w: 0.1, h: 0.2 }, DEFAULT_REFRAME, 1920, 1080, 1080, 1920)!
    expect(r.x + r.w / 2).toBeCloseTo(540)
    expect(r.y + r.h / 2).toBeCloseTo(960)
    expect(r.h).toBeCloseTo(0.2 * 1920)
    // A face outside the crop is dropped.
    expect(sourceBoxToOutput({ x: 0.05, y: 0.5, w: 0.05, h: 0.1 }, DEFAULT_REFRAME, 1920, 1080, 1080, 1920)).toBeNull()
  })

  it('clusters repeated detections with time weights', () => {
    const boxes = [...Array(9)].map((_, i) => ({ x: 400 + i, y: 600, w: 300, h: 300 })).concat([{ x: 100, y: 1500, w: 100, h: 100 }])
    const c = clusterFaces(boxes, 1080, 1920)
    expect(c).toHaveLength(2)
    expect(c.map((f) => f.weight).sort()).toEqual([0.1, 0.9])
  })
})

/** Context that records fill colours and every call. */
function recorder() {
  const fills: string[] = []
  const calls: string[] = []
  const state: Record<string, unknown> = {}
  const ctx = new Proxy(state, {
    get(target, prop: string) {
      if (prop === 'measureText') return (t: string) => ({ width: t.length * 20 })
      if (prop === 'createLinearGradient') return () => ({ addColorStop: () => undefined })
      if (prop === 'fill' || prop === 'fillRect') return () => fills.push(String(target.fillStyle))
      if (prop in target) return target[prop]
      return (...a: unknown[]) => calls.push(`${prop}(${a.length})`)
    },
    set(target, prop: string, value) {
      target[prop] = value
      return true
    },
  })
  return { ctx: ctx as unknown as CanvasRenderingContext2D, fills, calls }
}

describe('safe-zone guide is preview-only', () => {
  it('drawSafeGuides tints the covered area in the preview', () => {
    const { ctx, fills } = recorder()
    drawSafeGuides(ctx, 'tiktok', 1080, 1920, { faces: [{ x: 1, y: 1, w: 10, h: 10 }] })
    expect(fills.some((f) => f.startsWith('rgba(236,72,153'))).toBe(true)
    const none = recorder()
    drawSafeGuides(none.ctx, 'tiktok', 1920, 1080)
    expect(none.fills).toEqual([])
  })

  it('an exported frame is identical with the guide on or off', () => {
    const style = getPreset('hormozi')
    const words = ['Stay', 'clear', 'of', 'the', 'buttons'].map((text, i) => ({ id: `w${i}`, text, start: i * 0.3, end: i * 0.3 + 0.25 }))
    const plan = (show: boolean): RenderPlan => ({
      width: 1080,
      height: 1920,
      fps: 30,
      kept: [{ start: 0, end: 2 }],
      pages: buildPages(words, style),
      style,
      brand: { ...DEFAULT_BRAND, safeZone: 'tiktok', showSafeZone: show },
      meta: {},
      reframe: DEFAULT_REFRAME,
      captions: true,
    })
    const on = recorder()
    const off = recorder()
    composeFrame(on.ctx, plan(true), null, 1920, 1080, 0.4)
    composeFrame(off.ctx, plan(false), null, 1920, 1080, 0.4)
    expect(on.fills).toEqual(off.fills)
    expect(on.calls).toEqual(off.calls)
    expect(on.fills.some((f) => f.startsWith('rgba(236,72,153'))).toBe(false)
  })

  it('no export or worker module imports the guide renderer', () => {
    const dir = join(process.cwd(), 'src/export')
    for (const f of readdirSync(dir).filter((x) => /\.tsx?$/.test(x))) {
      expect(readFileSync(join(dir, f), 'utf8'), f).not.toMatch(/safe-guides|SafeZoneControls/)
    }
  })
})
