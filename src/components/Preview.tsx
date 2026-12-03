import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { useEdit } from '../app/useEdit'
import { registerVideo, setKeptRanges, togglePlay } from '../app/player'
import { drawCaptions } from '../render/captions'
import { drawSubline } from '../ai/subline'
import { drawVideoFrame, outputSize, SAFE_ZONES } from '../render/frame'
import { useMediaUrl } from './useMedia'
import { getProject, uiStore, updateProject, useProject } from '../state/store'
import { useT } from '../i18n'
import { reframeAt } from '../ai/fx'
import { useFxPlan } from '../ai/useFx'
import { SfxPreview } from '../sfx/preview'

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
  const [dragging, setDragging] = useState<null | 'crop' | 'caption'>(null)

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
        const e = editRef.current
        drawCaptions(ctx, {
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
        if (p.brand.showSafeZone && H > W) {
          const z = SAFE_ZONES[p.brand.safeZone]
          ctx.save()
          ctx.fillStyle = 'rgba(236,72,153,0.18)'
          ctx.fillRect(0, 0, W, z.top * H)
          ctx.fillRect(0, H * (1 - z.bottom), W, z.bottom * H)
          ctx.fillRect(W * (1 - z.right), z.top * H, z.right * W, H * (1 - z.top - z.bottom))
          ctx.strokeStyle = 'rgba(250,204,21,0.9)'
          ctx.setLineDash([8, 6])
          ctx.lineWidth = 2
          ctx.strokeRect(z.left * W, z.top * H, W * (1 - z.left - z.right), H * (1 - z.top - z.bottom))
          ctx.restore()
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

  // Drag: near the captions moves them, anywhere else pans the crop.
  const last = useRef<{ x: number; y: number } | null>(null)
  const onPointerDown = (e: RPointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const fy = (e.clientY - r.top) / r.height
    const p = getProject()
    if (!p) return
    const mode = Math.abs(fy - p.brand.positionY) < 0.09 ? 'caption' : 'crop'
    setDragging(mode)
    last.current = { x: e.clientX, y: e.clientY }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onPointerMove = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (!dragging || !last.current) return
    const r = e.currentTarget.getBoundingClientRect()
    const dx = (e.clientX - last.current.x) / r.width
    const dy = (e.clientY - last.current.y) / r.height
    last.current = { x: e.clientX, y: e.clientY }
    if (dragging === 'caption') {
      updateProject((p) => ({ ...p, brand: { ...p.brand, positionY: clamp(p.brand.positionY + dy, 0.08, 0.95) } }), { key: 'drag-caption' })
    } else {
      updateProject(
        (p) => ({ ...p, reframe: { ...p.reframe, x: clamp(p.reframe.x + dx * 1.5, 0, 1), y: clamp(p.reframe.y + dy * 1.5, 0, 1) } }),
        { key: 'drag-crop' },
      )
    }
  }
  const onPointerUp = () => {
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
          style={{ cursor: dragging === 'caption' ? 'ns-resize' : dragging ? 'grabbing' : 'grab' }}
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
