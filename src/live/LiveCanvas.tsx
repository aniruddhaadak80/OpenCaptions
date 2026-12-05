import { useEffect, useMemo, useRef } from 'react'
import { ensureFont } from '../captions/fonts'
import { DEFAULT_BRAND, type BrandKit, type CaptionStyle } from '../captions/types'
import type { Word } from '../engine/types'
import { buildPages, drawCaptions } from '../render/captions'
import { renderTime } from './display'
import { drawTranslation } from './draw'

export interface LiveCanvasProps {
  words: readonly Word[]
  style: CaptionStyle
  language: string
  translation: { text: string; language: string } | null
  positionY: number
  scale: number
  width: number
  height: number
  /** 'stage' paints a dark preview stage; 'transparent' leaves the canvas clear (overlays). */
  background: 'stage' | 'transparent' | 'green' | 'black'
  /** Session clock in seconds. */
  now?: () => number
  className?: string
  label: string
}

const BG: Record<string, string> = { green: '#00b140', black: '#000000' }

/** Draws live captions with the production caption renderer, every animation frame. */
export function LiveCanvas(p: LiveCanvasProps) {
  const ref = useRef<HTMLCanvasElement>(null)
  const pages = useMemo(() => buildPages(p.words, p.style, p.language), [p.words, p.style, p.language])
  const brand: BrandKit = useMemo(
    () => ({ ...DEFAULT_BRAND, safeZone: 'none', positionY: p.positionY, scale: p.scale }),
    [p.positionY, p.scale],
  )
  const latest = useRef({ pages, brand, p })
  useEffect(() => {
    latest.current = { pages, brand, p }
  })

  useEffect(() => {
    void ensureFont(p.style.font.family, p.style.font.weight, p.words.map((w) => w.text).join(' ').slice(0, 40) || 'Aa')
  }, [p.style, p.words])

  useEffect(() => {
    const c = ref.current
    const ctx = c?.getContext('2d')
    if (!c || !ctx) return
    let raf = 0
    const draw = () => {
      raf = requestAnimationFrame(draw)
      const { pages, brand, p } = latest.current
      const now = p.now ? p.now() : performance.now() / 1000
      const W = c.width
      const H = c.height
      ctx.clearRect(0, 0, W, H)
      if (p.background === 'stage') {
        const g = ctx.createLinearGradient(0, 0, W, H)
        g.addColorStop(0, '#1b1530')
        g.addColorStop(1, '#0b0b12')
        ctx.fillStyle = g
        ctx.fillRect(0, 0, W, H)
      } else if (BG[p.background]) {
        ctx.fillStyle = BG[p.background]
        ctx.fillRect(0, 0, W, H)
      }
      const t = renderTime(p.words, now)
      const bounds = drawCaptions(ctx, { pages, time: t, style: p.style, brand, width: W, height: H, language: p.language })
      if (p.translation?.text) drawTranslation(ctx, p.translation.text, bounds, W, H, brand.positionY, p.translation.language)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [])

  return <canvas ref={ref} width={p.width} height={p.height} className={p.className} role="img" aria-label={p.label} data-testid="live-canvas" />
}
