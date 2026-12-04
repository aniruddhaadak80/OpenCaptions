import { useEffect, useMemo, useRef } from 'react'
import type { Word } from '../engine'
import { DEFAULT_BRAND, type BrandKit, type CaptionStyle } from '../captions/types'
import { buildPages, drawCaptions } from '../render/captions'
import { drawOverlays } from '../render/overlays'
import type { Overlays } from '../captions/overlays'
import { drawBackdrop, reducedMotion, whenIdle } from './backdrop'
import { ensureFont } from '../captions/fonts'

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
  overlays,
  zoom = 0,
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
  /** Progress bar / title card / stickers drawn over the captions (template thumbnails). */
  overlays?: Overlays
  /** 0..1: pulse a punch-in on the backdrop to preview auto-zoom. */
  zoom?: number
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
      if (zoom > 0) {
        // A punch-in on every other word, like auto-zoom on emphasised words.
        const k = still ? 0 : Math.max(0, Math.sin((tt / 0.84) * Math.PI)) ** 4
        const s = 1 + (0.04 + 0.1 * zoom) * k
        ctx.save()
        ctx.translate(c.width / 2, c.height / 2)
        ctx.scale(s, s)
        ctx.translate(-c.width / 2, -c.height / 2)
        drawBackdrop(ctx, c.width, c.height, el, hue, scratch)
        ctx.restore()
      } else drawBackdrop(ctx, c.width, c.height, el, hue, scratch)
      // Still thumbnails show finished entrances (no half-blurred or flipped pages).
      drawCaptions(ctx, { pages, time: tt, style, brand: fullBrand, width: c.width, height: c.height, settled: still })
      if (overlays)
        drawOverlays(ctx, { overlays, time: tt, progress: tt / total, style, brand: fullBrand, width: c.width, height: c.height, settled: still })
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
        // Caption fonts load on demand: redraw the still frame once this style's font is in.
        void ensureFont(style.font.family, style.font.weight, text).then(() => {
          if (!cancelled) render(start + total * 450)
        })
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
  }, [pages, style, fullBrand, hue, total, paused, text, overlays, zoom])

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
