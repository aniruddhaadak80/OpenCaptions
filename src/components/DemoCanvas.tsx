import { useEffect, useMemo, useRef } from 'react'
import type { Word } from '../engine'
import { DEFAULT_BRAND, type BrandKit, type CaptionStyle } from '../captions/types'
import { buildPages, drawCaptions } from '../render/captions'

function demoWords(text: string, start = 0.15, per = 0.42): Word[] {
  return text.split(' ').map((w, i) => ({ id: `d${i}`, text: w, start: start + i * per, end: start + i * per + per * 0.9 }))
}

// One shared ticker for every demo canvas on the page, capped at ~30 fps: the samples
// read just as smooth and it halves main-thread time on phones.
const FRAME_MS = 1000 / 30
const subscribers = new Set<(now: number) => void>()
let raf = 0
let last = 0
function tick(now: number) {
  if (now - last >= FRAME_MS - 2) {
    last = now
    subscribers.forEach((f) => f(now))
  }
  raf = subscribers.size ? requestAnimationFrame(tick) : 0
}
function subscribe(f: (now: number) => void) {
  subscribers.add(f)
  if (!raf) raf = requestAnimationFrame(tick)
  return () => {
    subscribers.delete(f)
  }
}

// Animation starts once the page has loaded and gone idle, so it never competes with
// first paint and hydration.
let ready: Promise<void> | null = null
function whenIdle(): Promise<void> {
  if (ready) return ready
  ready = new Promise<void>((resolve) => {
    const idle = () =>
      'requestIdleCallback' in window ? window.requestIdleCallback(() => resolve(), { timeout: 2500 }) : setTimeout(resolve, 600)
    if (document.readyState === 'complete') idle()
    else window.addEventListener('load', idle, { once: true })
  })
  return ready
}

const reducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** Soft blurry backdrop: painted small and scaled up, since it has no detail to lose. */
const BACKDROP_SCALE = 8
function drawBackdrop(ctx: CanvasRenderingContext2D, w: number, h: number, t: number, hue: number, scratch: HTMLCanvasElement) {
  const sw = Math.max(8, Math.round(w / BACKDROP_SCALE))
  const sh = Math.max(8, Math.round(h / BACKDROP_SCALE))
  if (scratch.width !== sw || scratch.height !== sh) {
    scratch.width = sw
    scratch.height = sh
  }
  const sctx = scratch.getContext('2d')
  if (!sctx) return
  paintBackdrop(sctx, sw, sh, t, hue)
  ctx.save()
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'low'
  ctx.drawImage(scratch, 0, 0, w, h)
  ctx.restore()
}

function paintBackdrop(ctx: CanvasRenderingContext2D, w: number, h: number, t: number, hue: number) {
  const g = ctx.createLinearGradient(0, 0, w, h)
  g.addColorStop(0, `hsl(${hue} 55% 14%)`)
  g.addColorStop(1, `hsl(${(hue + 60) % 360} 50% 8%)`)
  ctx.fillStyle = g
  ctx.fillRect(0, 0, w, h)
  const blobs = [
    { x: 0.3 + Math.sin(t * 0.5) * 0.15, y: 0.35 + Math.cos(t * 0.4) * 0.1, r: 0.55, c: `hsla(${hue + 20} 90% 55% / 0.55)` },
    { x: 0.75 + Math.cos(t * 0.35) * 0.12, y: 0.6 + Math.sin(t * 0.45) * 0.12, r: 0.5, c: `hsla(${hue + 320} 85% 58% / 0.45)` },
    { x: 0.5 + Math.sin(t * 0.3) * 0.2, y: 0.95, r: 0.45, c: `hsla(${hue + 40} 95% 55% / 0.35)` },
  ]
  for (const b of blobs) {
    const rg = ctx.createRadialGradient(b.x * w, b.y * h, 0, b.x * w, b.y * h, b.r * Math.max(w, h))
    rg.addColorStop(0, b.c)
    rg.addColorStop(1, 'transparent')
    ctx.fillStyle = rg
    ctx.fillRect(0, 0, w, h)
  }
  // A soft "person" silhouette so captions read as sitting on a real shot.
  ctx.save()
  ctx.fillStyle = 'rgba(0,0,0,0.35)'
  ctx.beginPath()
  ctx.ellipse(w * 0.5, h * 0.36, w * 0.17, w * 0.2, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.beginPath()
  ctx.ellipse(w * 0.5, h * 0.82, w * 0.42, h * 0.3, 0, Math.PI, 0)
  ctx.fill()
  ctx.restore()
}

/**
 * Self-animating caption sample on a synthetic backdrop, used for the hero and the
 * style gallery. Uses the production renderer.
 */
export function DemoCanvas({
  style,
  text,
  width,
  height,
  hue = 260,
  brand,
  className,
  paused,
  label,
}: {
  style: CaptionStyle
  text: string
  width: number
  height: number
  hue?: number
  brand?: Partial<BrandKit>
  className?: string
  paused?: boolean
  label?: string
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const words = useMemo(() => demoWords(text), [text])
  const pages = useMemo(() => buildPages(words, style), [words, style])
  const total = (words.at(-1)?.end ?? 2) + 0.9
  const fullBrand = useMemo(() => ({ ...DEFAULT_BRAND, safeZone: 'none' as const, positionY: 0.66, ...brand }), [brand])

  useEffect(() => {
    const c = ref.current
    const ctx = c?.getContext('2d')
    if (!c || !ctx) return
    const scratch = document.createElement('canvas')
    const still = paused || reducedMotion()
    const start = performance.now()
    const render = (now: number) => {
      const el = (now - start) / 1000
      const tt = still ? total * 0.45 : el % total
      drawBackdrop(ctx, c.width, c.height, el, hue, scratch)
      // Still thumbnails show finished entrances (no half-blurred or flipped pages).
      drawCaptions(ctx, { pages, time: tt, style, brand: fullBrand, width: c.width, height: c.height, settled: still })
    }
    // Nothing is drawn until the canvas scrolls into view: the first frame shows a full
    // caption line, then it animates once the page is idle. Off-screen canvases pause.
    let unsub: (() => void) | null = null
    let visible = false
    let drawn = false
    let cancelled = false
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting
      if (visible && !drawn) {
        drawn = true
        render(start + total * 450)
      }
      if (!visible && unsub) {
        unsub()
        unsub = null
      }
      if (visible && !unsub && !still)
        void whenIdle().then(() => {
          if (!cancelled && visible && !unsub) unsub = subscribe(render)
        })
    })
    io.observe(c)
    return () => {
      cancelled = true
      io.disconnect()
      unsub?.()
    }
  }, [pages, style, fullBrand, hue, total, paused])

  // Render at 2× so small thumbnails keep crisp, evenly spaced glyphs (3× costs 2.25× the pixels for little gain).
  const dpr = 2
  return (
    <canvas
      ref={ref}
      width={Math.round(width * dpr)}
      height={Math.round(height * dpr)}
      style={{ width, height }}
      className={className}
      role="img"
      aria-label={label ?? `${style.name} caption style preview`}
    />
  )
}
