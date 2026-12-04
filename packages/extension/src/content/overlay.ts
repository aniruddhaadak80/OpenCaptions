/**
 * The caption overlay drawn over a page's video: a closed shadow root holding one canvas sized to
 * the video's box, drawn every frame with the app's own caption renderer and styles, plus an
 * optional translation line, a small status pill, and a screen-reader live region.
 * Never reads the page's media: it only measures where the largest visible video sits.
 * All text goes in with textContent / canvas fillText, never as HTML.
 */
import { buildPages, drawCaptions, findPage } from '../../../../src/render/captions'
import { getPreset } from '../../../../src/captions/presets'
import { DEFAULT_BRAND, type BrandKit, type CaptionStyle } from '../../../../src/captions/types'
import { FALLBACK_STACK } from '../../../../src/render/font-stack'
import type { CaptionPage, Word } from '../../../../src/engine/types'
import { appendWords, LagClock } from '../shared/live'
import type { CaptureStatus, TranslatedCue } from '../shared/messages'
import type { ExtensionSettings } from '../shared/settings'

export interface Rect {
  left: number
  top: number
  width: number
  height: number
}

/** Smallest video worth captioning (thumbnails and previews are skipped). */
const MIN_W = 200
const MIN_H = 112

/**
 * The video to caption: the largest one that is on screen and big enough, preferring one that
 * is playing. Null when there is none (then captions sit over the viewport, e.g. audio-only pages).
 */
export function pickVideo(doc: Document, viewport = { width: doc.documentElement.clientWidth || 1, height: doc.documentElement.clientHeight || 1 }): HTMLVideoElement | null {
  let best: { v: HTMLVideoElement; score: number } | null = null
  for (const v of Array.from(doc.querySelectorAll('video'))) {
    const r = v.getBoundingClientRect()
    const w = Math.min(r.right, viewport.width) - Math.max(r.left, 0)
    const h = Math.min(r.bottom, viewport.height) - Math.max(r.top, 0)
    if (r.width < MIN_W || r.height < MIN_H || w <= 0 || h <= 0) continue
    const style = doc.defaultView?.getComputedStyle(v)
    if (style && (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0)) continue
    const playing = !v.paused && !v.ended
    const score = w * h * (playing ? 4 : 1)
    if (!best || score > best.score) best = { v, score }
  }
  return best?.v ?? null
}

/** Where the caption canvas goes: over the video when there is one, otherwise the whole viewport. */
export function targetRect(video: Element | null, viewport: { width: number; height: number }): Rect {
  if (!video) return { left: 0, top: 0, width: viewport.width, height: viewport.height }
  const r = video.getBoundingClientRect()
  return { left: r.left, top: r.top, width: r.width, height: r.height }
}

/** Brand kit for the overlay: the style's own look with the popup's size and position. */
export function brandFor(settings: ExtensionSettings): BrandKit {
  return { ...DEFAULT_BRAND, safeZone: 'none', scale: settings.size, positionY: settings.position }
}

/** Key a page by its start (ms): pages re-flow as words arrive, starts of finished pages do not. */
export const pageKey = (p: Pick<CaptionPage, 'start'>) => Math.round(p.start * 1000)

type Translate = (text: string) => Promise<string>

export interface OverlayDeps {
  now?: () => number
  /** Translator for the second line; null when translation is off or unavailable. */
  translate?: Translate | null
  /** Called with finished translated cues (for the translated SRT export). */
  onTranslated?: (cues: TranslatedCue[]) => void
  message?: (key: string, subs?: string[]) => string
}

export class CaptionOverlay {
  readonly host: HTMLElement
  private readonly root: ShadowRoot
  private readonly canvas: HTMLCanvasElement
  private readonly pill: HTMLElement
  private readonly live: HTMLElement
  private settings: ExtensionSettings
  private style: CaptionStyle
  private brand: BrandKit
  private words: Word[] = []
  private pages: CaptionPage[] = []
  private language = ''
  private clock = new LagClock()
  private translations = new Map<number, string>()
  private inFlight = new Set<number>()
  private lastSpoken = ''
  private raf = 0
  private video: HTMLVideoElement | null = null
  private lastPick = -Infinity
  private readonly now: () => number
  private translate: Translate | null
  private readonly onTranslated?: (cues: TranslatedCue[]) => void
  private readonly msg: (key: string, subs?: string[]) => string

  constructor(
    private readonly doc: Document,
    settings: ExtensionSettings,
    deps: OverlayDeps = {},
  ) {
    this.now = deps.now ?? (() => performance.now())
    this.translate = deps.translate ?? null
    this.onTranslated = deps.onTranslated
    this.msg = deps.message ?? ((k) => k)
    this.settings = settings
    this.style = getPreset(settings.styleId)
    this.brand = brandFor(settings)

    this.host = doc.createElement('opencaptions-overlay')
    this.host.setAttribute('data-opencaptions', '')
    // Inline style on the host so page CSS cannot hide or move it; inside, the shadow root is closed.
    this.host.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647;display:block;contain:strict;'
    this.root = this.host.attachShadow({ mode: 'closed' })
    const css = doc.createElement('style')
    css.textContent = `
      canvas{position:fixed;left:0;top:0;pointer-events:none}
      .pill{position:fixed;right:16px;bottom:16px;max-width:min(360px,80vw);padding:8px 12px;border-radius:999px;
        background:#14111f;color:#f5f3ff;font:600 13px/1.3 'Noto Sans Bengali','Noto Sans Devanagari',system-ui,sans-serif;box-shadow:0 4px 18px rgba(0,0,0,.35);
        border:1px solid #7c3aed}
      .pill[hidden]{display:none}
      .sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}`
    this.canvas = doc.createElement('canvas')
    this.canvas.setAttribute('aria-hidden', 'true')
    this.pill = doc.createElement('div')
    this.pill.className = 'pill'
    this.pill.setAttribute('role', 'status')
    this.pill.hidden = true
    this.live = doc.createElement('div')
    this.live.className = 'sr'
    this.live.setAttribute('aria-live', 'polite')
    this.live.setAttribute('lang', '')
    this.root.append(css, this.canvas, this.pill, this.live)
    this.onFullscreen = this.onFullscreen.bind(this)
  }

  mount(): void {
    if (!this.host.isConnected) (this.doc.fullscreenElement && this.doc.fullscreenElement.tagName !== 'VIDEO' ? this.doc.fullscreenElement : this.doc.documentElement).append(this.host)
    this.doc.addEventListener('fullscreenchange', this.onFullscreen)
    const loop = () => {
      this.draw()
      this.raf = requestAnimationFrame(loop)
    }
    if (!this.raf && typeof requestAnimationFrame === 'function') this.raf = requestAnimationFrame(loop)
  }

  unmount(): void {
    if (this.raf) cancelAnimationFrame(this.raf)
    this.raf = 0
    this.doc.removeEventListener('fullscreenchange', this.onFullscreen)
    this.host.remove()
  }

  /** In fullscreen only the fullscreen element's subtree is painted: move the overlay into it. */
  private onFullscreen(): void {
    const fs = this.doc.fullscreenElement
    const parent = fs && fs.tagName !== 'VIDEO' ? fs : this.doc.documentElement
    if (this.host.parentElement !== parent) parent.append(this.host)
  }

  setSettings(settings: ExtensionSettings): void {
    const restyle = settings.styleId !== this.settings.styleId
    this.settings = settings
    this.style = getPreset(settings.styleId)
    this.brand = brandFor(settings)
    if (restyle) this.pages = buildPages(this.words, this.style, this.language)
  }

  setTranslator(t: Translate | null): void {
    this.translate = t
    this.translations.clear()
    this.inFlight.clear()
    this.translatePages()
  }

  get pageCount(): number {
    return this.pages.length
  }

  addWords(words: Word[], captureNowSec: number, language: string): void {
    this.language = language
    this.live.setAttribute('lang', language)
    this.clock.onBatch(this.now(), captureNowSec, words)
    this.words = appendWords(this.words, words, 3000)
    this.pages = buildPages(this.words, this.style, language)
    this.translatePages()
  }

  setStatus(status: CaptureStatus): void {
    let text = ''
    if (status.state === 'loading') text = this.msg('overlayLoading', [String(Math.round((status.progress ?? 0) * 100))])
    else if (status.state === 'error') text = this.msg(status.error ?? 'errGeneric')
    else if (status.state === 'listening' && !this.words.length) text = this.msg('overlayListening')
    this.pill.textContent = text
    this.pill.hidden = !text
  }

  get statusText(): string {
    return this.pill.hidden ? '' : (this.pill.textContent ?? '')
  }

  /** Text the live region last announced (tests). */
  get spoken(): string {
    return this.live.textContent ?? ''
  }

  /** Translate pages that are complete: every page but the last, which may still grow. */
  private translatePages(): void {
    const tr = this.translate
    if (!tr) return
    const done = this.pages.slice(0, -1).concat(this.isLastPageSettled() ? this.pages.slice(-1) : [])
    for (const p of done) {
      const key = pageKey(p)
      if (this.translations.has(key) || this.inFlight.has(key)) continue
      this.inFlight.add(key)
      const text = p.text.replace(/\n/g, ' ')
      tr(text)
        .then((out) => {
          this.translations.set(key, out)
          this.onTranslated?.([{ start: p.start, end: p.end, text: out }])
        })
        .catch(() => this.translations.set(key, ''))
        .finally(() => this.inFlight.delete(key))
    }
  }

  private isLastPageSettled(): boolean {
    const last = this.pages[this.pages.length - 1]
    if (!last) return false
    const t = this.clock.displayTime(this.now())
    return t !== null && t > last.end + 1.5
  }

  /** Draw one frame. Public so tests can step frames without requestAnimationFrame. */
  draw(): void {
    const view = this.doc.defaultView
    const vw = this.doc.documentElement.clientWidth || view?.innerWidth || 1
    const vh = this.doc.documentElement.clientHeight || view?.innerHeight || 1
    const nowMs = this.now()
    if (nowMs - this.lastPick > 500 || (this.video && !this.video.isConnected)) {
      this.video = pickVideo(this.doc, { width: vw, height: vh })
      this.lastPick = nowMs
    }
    const r = targetRect(this.video, { width: vw, height: vh })
    const dpr = Math.min(2, view?.devicePixelRatio || 1)
    const W = Math.max(1, Math.round(r.width * dpr))
    const H = Math.max(1, Math.round(r.height * dpr))
    if (this.canvas.width !== W || this.canvas.height !== H) {
      this.canvas.width = W
      this.canvas.height = H
    }
    this.canvas.style.transform = `translate(${Math.round(r.left)}px, ${Math.round(r.top)}px)`
    this.canvas.style.width = `${r.width}px`
    this.canvas.style.height = `${r.height}px`

    const t = this.clock.displayTime(nowMs)
    if (t !== null && this.pages.length && this.translate && this.isLastPageSettled()) this.translatePages()
    const found = t === null ? null : findPage(this.pages, t)
    const spoken = found ? found.page.text.replace(/\n/g, ' ') : ''
    const translated = found ? this.translations.get(pageKey(found.page)) ?? '' : ''
    const announce = translated ? `${spoken} — ${translated}` : spoken
    if (announce && announce !== this.lastSpoken) {
      this.lastSpoken = announce
      this.live.textContent = announce
    }

    const ctx = this.canvas.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, W, H)
    if (t === null) return
    const bounds = drawCaptions(ctx, { pages: this.pages, time: t, style: this.style, brand: this.brand, width: W, height: H, language: this.language })
    if (bounds && translated) this.drawTranslation(ctx, translated, bounds, W, H)
  }

  private drawTranslation(ctx: CanvasRenderingContext2D, text: string, b: { cy: number; h: number }, W: number, H: number): void {
    const size = Math.max(12, Math.min(W, H) * 0.042 * this.settings.size)
    ctx.save()
    ctx.font = `600 ${size}px ${FALLBACK_STACK}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    let line = text
    while (ctx.measureText(line).width > W * 0.9 && line.length > 4) line = `${line.slice(0, Math.floor(line.length * 0.9)).trimEnd()}…`
    const below = b.cy + b.h / 2 + size * 1.1
    const y = below + size < H ? below : b.cy - b.h / 2 - size * 0.9
    const w = ctx.measureText(line).width + size * 0.9
    ctx.fillStyle = 'rgba(10,8,20,0.78)'
    ctx.beginPath()
    ctx.roundRect?.(W / 2 - w / 2, y - size * 0.75, w, size * 1.5, size * 0.4)
    ctx.fill()
    ctx.fillStyle = '#ffffff'
    ctx.fillText(line, W / 2, y)
    ctx.restore()
  }
}
