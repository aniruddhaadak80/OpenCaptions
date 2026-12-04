/**
 * "Auto-place": move the captions and the hook/title card out of the selected platform's UI and,
 * when face tracking has run, off the speaker's face. One undoable edit.
 */
import type { CaptionPage } from '../engine/types'
import type { CaptionStyle } from '../captions/types'
import { resolveOverlays } from '../captions/overlays'
import { fontString } from '../render/font-stack'
import { buildFxPlan, fxOf, reframeAt, type FxPlan } from '../ai/fx'
import { isSpaced } from '../ai/translate'
import { drawCaptions } from '../render/captions'
import { outputSize, safeArea } from '../render/frame'
import { autoPlace, clusterFaces, sourceBoxToOutput, zoneApplies, type FaceBox, type Rect } from '../render/safe-zones'
import type { FaceSample } from '../reframe/track'
import type { Project } from '../state/project'
import { getProject, updateProject } from '../state/store'
import { getPreset } from '../captions/presets'
import { buildEditedPages } from '../textedit/pages'
import { captionWords, removedRanges } from '../timeline/edit'
import { censoredIds, censorOf, maskCaptionWords } from '../censor'

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

function scratchContext(W: number, H: number): Ctx2D | null {
  try {
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(W, H).getContext('2d')
    const c = document.createElement('canvas')
    c.width = W
    c.height = H
    return c.getContext('2d')
  } catch {
    return null
  }
}

/** Face detections saved by face tracking (older tracks only have the smoothed centre path). */
export function faceSamples(p: Pick<Project, 'fx'>): FaceSample[] {
  const track = p.fx?.track
  if (!track) return []
  if (track.faces?.length) return track.faces
  return track.coverage > 0 ? track.points.map((pt) => ({ t: pt.t, x: pt.x, y: pt.y, size: 0.22, score: 1 })) : []
}

function fxPlanFor(p: Project, style: CaptionStyle): FxPlan | undefined {
  return buildFxPlan({ fx: fxOf(p), words: p.words, meta: p.meta, styleEmphasis: style.emphasis, spaced: isSpaced(p.language) })
}

/** One face sample as an output-pixel box. */
function faceRect(p: Project, plan: FxPlan | undefined, s: FaceSample, W: number, H: number): Rect | null {
  const m = p.media
  if (!m?.width || !m.height) return null
  const r = reframeAt(p.reframe, plan, s.t, m.width, m.height, W, H)
  // BlazeFace boxes are about square in pixels; pad a little for hair and chin.
  return sourceBoxToOutput({ x: s.x, y: s.y, w: ((s.size * m.height) / m.width) * 1.15, h: s.size * 1.25 }, r, m.width, m.height, W, H)
}

/** Face boxes (output pixels) seen while `inWindow(t)` holds, merged into weighted clusters. */
export function faceBoxes(p: Project, style: CaptionStyle, W: number, H: number, inWindow: (t: number) => boolean = () => true): FaceBox[] {
  const plan = fxPlanFor(p, style)
  const rects = faceSamples(p)
    .filter((s) => inWindow(s.t))
    .map((s) => faceRect(p, plan, s, W, H))
    .filter((r): r is Rect => !!r)
  return clusterFaces(rects, W, H)
}

/** Face boxes at (about) time `t`, for the preview guide. */
export function facesAt(p: Project, plan: FxPlan | undefined, t: number, W: number, H: number): Rect[] {
  const samples = faceSamples(p)
  if (!samples.length) return []
  let best: FaceSample | null = null
  for (const s of samples) if (Math.abs(s.t - t) <= 0.5 && (!best || Math.abs(s.t - t) < Math.abs(best.t - t))) best = s
  const r = best ? faceRect(p, plan, best, W, H) : null
  return r ? [r] : []
}

/** Largest caption block over (a sample of) the pages, and where the renderer puts it now. */
export function measureCaptionBlock(ctx: Ctx2D, p: Project, pages: readonly CaptionPage[], style: CaptionStyle, W: number, H: number): { w: number; h: number; cx: number; cy: number } | null {
  if (!pages.length) return null
  const step = Math.max(1, Math.ceil(pages.length / 60))
  let w = 0
  let h = 0
  const cys: number[] = []
  let cx = 0
  for (let i = 0; i < pages.length; i += step) {
    const pg = pages[i]
    ctx.save()
    const b = drawCaptions(ctx, { pages, time: (pg.start + pg.end) / 2, style, brand: p.brand, meta: p.meta, width: W, height: H, language: p.language ?? undefined, settled: true })
    ctx.restore()
    if (!b) continue
    w = Math.max(w, b.w)
    h = Math.max(h, b.h)
    cys.push(b.cy)
    cx = b.cx
  }
  if (!cys.length) return null
  cys.sort((a, b) => a - b)
  return { w, h, cx, cy: cys[cys.length >> 1] }
}

export interface AutoPlaceResult {
  /** Something changed (and an undo step was recorded). */
  moved: boolean
  captions: boolean
  title: boolean
  /** Face clusters taken into account (0 = no face data). */
  faces: number
  /** The zone does not apply (landscape/square output or "none"). */
  notPortrait: boolean
}

const r3 = (v: number) => Math.round(v * 1000) / 1000

/** The edited caption pages and style of a project (same derivation as useEdit). */
export function editedPages(p: Project): { pages: CaptionPage[]; style: CaptionStyle } {
  const removed = removedRanges(p.words, p.autoCuts)
  const style = getPreset(p.styleId)
  const cs = censorOf(p)
  const pages = buildEditedPages(maskCaptionWords(captionWords(p.words, removed), censoredIds(p.words, cs), cs.mode), style, p.language ?? undefined)
  return { pages, style }
}

/** Compute and apply the placement for the open project. */
export function runAutoPlace(): AutoPlaceResult {
  const none: AutoPlaceResult = { moved: false, captions: false, title: false, faces: 0, notPortrait: false }
  const p = getProject()
  if (!p?.media) return none
  const { pages, style } = editedPages(p)
  const { width: W, height: H } = outputSize(p.reframe.aspect, p.media.width, p.media.height, 1080)
  const zone = p.brand.safeZone === 'none' ? 'universal' : p.brand.safeZone
  if (!zoneApplies(zone, W, H)) return { ...none, notPortrait: true }
  const ctx = scratchContext(W, H)
  const legacy = safeArea(zone, W, H)
  const unit = Math.min(W, H)
  const brandPatch: Partial<Project['brand']> = {}
  let captionRect: Rect | null = null
  let facesUsed = 0

  const block = ctx ? measureCaptionBlock(ctx, { ...p, brand: { ...p.brand, safeZone: zone } }, pages, style, W, H) : null
  if (block) {
    const faces = faceBoxes(p, style, W, H, (t) => pages.some((pg) => t >= pg.start - 0.3 && t <= pg.end + 0.3))
    facesUsed = faces.length
    // Room above the block for emoji and pop/scale animations.
    const head = block.h * 0.3
    const place = autoPlace({
      box: { w: block.w, h: block.h + head },
      current: { x: block.cx, y: block.cy - head / 2 },
      W,
      H,
      zone,
      faces,
      minY: legacy.y / H,
      maxY: (legacy.y + legacy.h) / H,
    })
    const posY = r3((place.y + (head / 2) * place.scale) / H)
    const posX = r3(place.x / W)
    const centreX = (legacy.x + legacy.w / 2) / W
    if (place.moved) {
      brandPatch.positionY = posY
      brandPatch.positionX = Math.abs(posX - centreX) < 0.005 ? undefined : posX
      if (place.scale < 1) brandPatch.scale = r3(p.brand.scale * place.scale)
    }
    const bw = block.w * place.scale
    const bh = (block.h + head) * place.scale
    captionRect = { x: place.x - bw / 2, y: place.y - bh / 2, w: bw, h: bh }
  }

  // Hook / title card: vertical only (the renderer centres it in the safe area).
  const overlays = resolveOverlays(p.overlays)
  const title = overlays.title
  let titleY: number | null = null
  if (title.enabled && title.text.trim()) {
    let size = unit * (title.look === 'outline' ? 0.075 : 0.05)
    const family = p.brand.fontFamily ?? style.font.family
    const weight = Math.max(600, style.font.weight)
    let tw = title.text.length * size * 0.55
    if (ctx) {
      ctx.font = fontString(family, weight, size)
      tw = ctx.measureText(title.text.trim()).width
    }
    const maxW = legacy.w * (title.look === 'banner' ? 0.92 : 0.86)
    if (tw > maxW) {
      size *= Math.max(0.4, maxW / tw)
      tw = maxW
    }
    const padX = size * (title.look === 'banner' ? 0.8 : 0.6)
    const bw = title.look === 'banner' ? legacy.w : title.look === 'outline' ? tw + size * 0.3 : tw + padX * 2
    const bh = title.look === 'outline' ? size * 1.3 : size * 1.76
    const cx = legacy.x + legacy.w / 2
    const until = title.duration > 0 ? title.duration : Infinity
    const faces = faceBoxes(p, style, W, H, (t) => t <= until)
    facesUsed = Math.max(facesUsed, faces.length)
    const place = autoPlace({
      box: { w: bw, h: bh },
      current: { x: cx, y: title.y * H },
      W,
      H,
      zone,
      faces,
      avoid: captionRect ? [captionRect] : [],
      minY: (legacy.y + size) / H - bh / 2 / H,
      maxY: (legacy.y + legacy.h - size) / H + bh / 2 / H,
      fixedX: cx,
    })
    if (place.moved && Math.abs(place.y / H - title.y) > 0.002) titleY = r3(place.y / H)
  }

  const captionsMoved = Object.keys(brandPatch).length > 0
  const zoneChanged = p.brand.safeZone !== zone
  if (!captionsMoved && titleY == null && !zoneChanged) return { ...none, faces: facesUsed }
  updateProject((pp) => {
    const brand = { ...pp.brand, ...brandPatch, safeZone: zone }
    if ('positionX' in brandPatch && brandPatch.positionX === undefined) delete brand.positionX
    const next: Project = { ...pp, brand }
    if (titleY != null) {
      const o = resolveOverlays(pp.overlays)
      next.overlays = { ...o, title: { ...o.title, y: titleY } }
    }
    return next
  })
  return { moved: captionsMoved || titleY != null, captions: captionsMoved, title: titleY != null, faces: facesUsed, notPortrait: false }
}
