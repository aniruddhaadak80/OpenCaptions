import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { useEdit } from '../app/useEdit'
import { registerVideo, setKeptRanges, togglePlay } from '../app/player'
import { drawCaptions, type CaptionBounds } from '../render/captions'
import { drawOverlays, stickerMotion, stickerVisible } from '../render/overlays'
import { drawSafeGuides, drawSnapGuides } from '../render/safe-guides'
import { hasOverlays, resolveOverlays } from '../captions/overlays'
import { keptDuration, sourceToEditedTime } from '../engine/cutlist'
import { drawSubline } from '../ai/subline'
import { drawVideoFrame, outputSize, safeArea } from '../render/frame'
import { useMediaUrl } from './useMedia'
import { getProject, uiStore, updateProject, useProject } from '../state/store'
import { useT } from '../i18n'
import { reframeAt } from '../ai/fx'
import { useFxPlan } from '../ai/useFx'
import { SfxPreview } from '../sfx/preview'
import { AudioProPreview } from '../audio/preview'
import { usePreviewMix } from '../audio/usePreviewMix'
import { getAudioStatus } from '../audio/status'

/**
 * Live preview: the <video> plays hidden, and every animation frame is composed onto a
 * canvas with the exact renderer the exporter uses.
 */
export function Preview({ skipCuts }: { skipCuts: boolean }) {
  const t = useT()
  const url = useMediaUrl()
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const media = useProject((p) => p.media)
  const reframe = useProject((p) => p.reframe)
  const edit = useEdit()
  const [box, setBox] = useState({ w: 360, h: 640 })
  const [dragging, setDragging] = useState<null | 'crop' | 'caption' | 'sticker'>(null)
  // Where the captions were last drawn (canvas px), for hit-testing drags.
  const boundsRef = useRef<CaptionBounds | null>(null)
  const dragRef = useRef<{ mode: 'crop' | 'caption' | 'sticker'; stickerId?: string; x: number; y: number; snapX: boolean; snapY: boolean } | null>(null)

  const out = media ? outputSize(reframe.aspect, media.width, media.height, 1080) : { width: 1080, height: 1920 }
  const ratio = out.width / out.height

  useEffect(() => {
    const v = videoRef.current
    registerVideo(v)
    // Restore a playhead set before the video existed (sample clip, reopened project).
    const restore = () => {
      const t = uiStore.get().time
      if (v && t > 0 && v.currentTime === 0) v.currentTime = t
    }
    v?.addEventListener('loadedmetadata', restore, { once: true })
    return () => {
      v?.removeEventListener('loadedmetadata', restore)
      registerVideo(null)
    }
  }, [url])

  useEffect(() => setKeptRanges(edit.kept, skipCuts), [edit.kept, skipCuts])

  // Fit the frame inside the available area.
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => {
      const { width, height } = e.contentRect
      const w = Math.min(width, height * ratio)
      setBox({ w: Math.max(80, Math.floor(w)), h: Math.max(80, Math.floor(w / ratio)) })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [ratio])

  // Render loop: always on, so edits show up while paused too.
  const editRef = useRef(edit)
  useEffect(() => {
    editRef.current = edit
  }, [edit])
  // AI motion (auto-zoom, face tracking) and auto SFX, shared with the exporter.
  const fx = useFxPlan()
  const fxRef = useRef(fx)
  const sfx = useRef<SfxPreview | null>(null)
  useEffect(() => {
    fxRef.current = fx
    if (fx.cues.length) {
      sfx.current ??= new SfxPreview()
      sfx.current.preload()
    }
    if (sfx.current) {
      sfx.current.cues = fx.cues
      sfx.current.volume = fx.volume
    }
  }, [fx])
  // Pro audio (noise removal, loudness, music bed) through WebAudio, synced to the video.
  const mix = usePreviewMix()
  const pro = useRef<AudioProPreview | null>(null)
  useEffect(() => {
    if (mix) pro.current ??= new AudioProPreview()
    pro.current?.set(mix)
  }, [mix])
  useEffect(
    () => () => {
      // The <video> unmounts with the preview, so its volume needs no restoring.
      pro.current?.dispose(null)
      pro.current = null
    },
    [],
  )
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    let raf = 0
    const draw = () => {
      const p = getProject()
      const v = videoRef.current
      if (p && p.media) {
        const W = canvas.width
        const H = canvas.height
        const ready = v && v.readyState >= 2
        const time = v && ready ? v.currentTime : uiStore.get().time
        drawVideoFrame(ctx, ready ? v : null, p.media.width, p.media.height, W, H, reframeAt(p.reframe, fxRef.current.plan, time, p.media.width, p.media.height, W, H))
        sfx.current?.tick(time, !!v && !v.paused)
        if (pro.current) {
          pro.current.bypass = getAudioStatus().bypass
          pro.current.tick(time, v)
        }
        const e = editRef.current
        boundsRef.current = drawCaptions(ctx, {
          pages: e.pages,
          time,
          style: e.style,
          brand: p.brand,
          meta: p.meta,
          width: W,
          height: H,
          language: p.language ?? undefined,
          settled: !v || v.paused,
        })
        if (p.subtitles?.length) drawSubline(ctx, { cues: p.subtitles, time, style: e.style, brand: p.brand, width: W, height: H })
        if (hasOverlays(p.overlays)) {
          const total = keptDuration(e.kept)
          const edited = sourceToEditedTime(time, e.kept) ?? 0
          drawOverlays(ctx, {
            overlays: resolveOverlays(p.overlays),
            time,
            progress: total > 0 ? edited / total : 0,
            style: e.style,
            brand: p.brand,
            width: W,
            height: H,
            settled: !v || v.paused,
          })
        }
        if (p.brand.showSafeZone && H > W) drawSafeGuides(ctx, p.brand.safeZone, W, H)
        const drag = dragRef.current
        if (drag?.mode === 'caption' && boundsRef.current) {
          const a = safeArea(p.brand.safeZone, W, H)
          drawSnapGuides(ctx, W, H, { vertical: drag.snapX ? a.x + a.w / 2 : null, horizontal: drag.snapY ? H / 2 : null })
        }
      }
      raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [])

  const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1
  const cw = Math.round(box.w * dpr)
  const ch = Math.round(box.h * dpr)

  // Drag: a sticker moves it, the caption block moves the captions (both axes), anywhere else pans the crop.
  const last = useRef<{ x: number; y: number } | null>(null)
  const onPointerDown = (e: RPointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const fx = (e.clientX - r.left) / r.width
    const fy = (e.clientY - r.top) / r.height
    const p = getProject()
    if (!p) return
    const cw = e.currentTarget.width
    const chh = e.currentTarget.height
    const px = fx * cw
    const py = fy * chh
    const time = uiStore.get().time
    let mode: 'crop' | 'caption' | 'sticker' = 'crop'
    let stickerId: string | undefined
    // Topmost visible sticker under the pointer.
    const stickers = resolveOverlays(p.overlays).stickers
    for (let i = stickers.length - 1; i >= 0; i--) {
      const st = stickers[i]
      if (!stickerVisible(st, time)) continue
      const m = stickerMotion(st, time, true)
      const rad = (st.size * Math.min(cw, chh) * m.scale) / 2 + 6
      if (Math.hypot(px - st.x * cw, py - st.y * chh) <= rad) {
        mode = 'sticker'
        stickerId = st.id
        break
      }
    }
    if (mode === 'crop') {
      const b = boundsRef.current
      const pad = Math.min(cw, chh) * 0.03
      if (b && px >= b.x - pad && px <= b.x + b.w + pad && py >= b.y - pad && py <= b.y + b.h + pad) mode = 'caption'
      else if (!b && Math.abs(fy - p.brand.positionY) < 0.09) mode = 'caption'
    }
    const area0 = safeArea(p.brand.safeZone, cw, chh)
    // Unsnapped caption position, accumulated over the drag so snapping never gets sticky.
    dragRef.current = { mode, stickerId, x: p.brand.positionX ?? (area0.x + area0.w / 2) / cw, y: p.brand.positionY, snapX: false, snapY: false }
    setDragging(mode)
    last.current = { x: e.clientX, y: e.clientY }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onPointerMove = (e: RPointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current
    if (!dragging || !drag || !last.current) return
    const r = e.currentTarget.getBoundingClientRect()
    const dx = (e.clientX - last.current.x) / r.width
    const dy = (e.clientY - last.current.y) / r.height
    last.current = { x: e.clientX, y: e.clientY }
    if (drag.mode === 'sticker') {
      updateProject(
        (p) => {
          const o = resolveOverlays(p.overlays)
          return {
            ...p,
            overlays: {
              ...o,
              stickers: o.stickers.map((s) => (s.id === drag.stickerId ? { ...s, x: clamp(s.x + dx, 0.02, 0.98), y: clamp(s.y + dy, 0.02, 0.98) } : s)),
            },
          }
        },
        { key: 'drag-sticker' },
      )
    } else if (drag.mode === 'caption') {
      const cw = e.currentTarget.width
      const chh = e.currentTarget.height
      updateProject(
        (p) => {
          const area = safeArea(p.brand.safeZone, cw, chh)
          const centreX = (area.x + area.w / 2) / cw
          drag.x = clamp(drag.x + dx, 0.05, 0.95)
          drag.y = clamp(drag.y + dy, 0.08, 0.95)
          const rawX = drag.x
          const rawY = drag.y
          // Snap to the safe-area centre column and the frame's middle row.
          drag.snapX = Math.abs(rawX - centreX) < 0.02
          drag.snapY = Math.abs(rawY - 0.5) < 0.015
          return {
            ...p,
            brand: { ...p.brand, positionX: drag.snapX ? undefined : rawX, positionY: drag.snapY ? 0.5 : rawY },
          }
        },
        { key: 'drag-caption' },
      )
    } else {
      updateProject(
        (p) => ({ ...p, reframe: { ...p.reframe, x: clamp(p.reframe.x + dx * 1.5, 0, 1), y: clamp(p.reframe.y + dy * 1.5, 0, 1) } }),
        { key: 'drag-crop' },
      )
    }
  }
  const onPointerUp = () => {
    dragRef.current = null
    setDragging(null)
    last.current = null
  }

  return (
    <div ref={wrapRef} className="relative flex-1 min-h-0 w-full flex items-center justify-center">
      {url && <video ref={videoRef} src={url} playsInline preload="auto" className="hidden" />}
      <div
        className="relative rounded-[20px] overflow-hidden ring-1 ring-line shadow-[0_30px_80px_-20px_rgba(0,0,0,0.6)] bg-black"
        style={{ width: box.w, height: box.h }}
      >
        <canvas
          ref={canvasRef}
          width={cw}
          height={ch}
          data-testid="preview-canvas"
          aria-label={t('format.dragHint')}
          role="img"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onDoubleClick={() => togglePlay()}
          className="block size-full touch-none"
          style={{ cursor: dragging === 'caption' || dragging === 'sticker' ? 'move' : dragging ? 'grabbing' : 'grab' }}
        />
        <div className="pointer-events-none absolute top-2.5 left-2.5 rounded-full bg-black/55 backdrop-blur px-2 py-0.5 font-mono text-[10px] text-white/80">
          {out.width}×{out.height}
        </div>
      </div>
    </div>
  )
}

function clamp(x: number, a: number, b: number) {
  return Math.max(a, Math.min(b, x))
}
