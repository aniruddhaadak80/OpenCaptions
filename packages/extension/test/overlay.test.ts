import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CaptionOverlay, brandFor, pageKey, pickVideo, targetRect } from '../src/content/overlay'
import { DEFAULT_SETTINGS } from '../src/shared/settings'

function video(rect: { left: number; top: number; width: number; height: number }, playing = false): HTMLVideoElement {
  const v = document.createElement('video')
  v.getBoundingClientRect = () => ({ ...rect, right: rect.left + rect.width, bottom: rect.top + rect.height, x: rect.left, y: rect.top, toJSON() {} }) as DOMRect
  Object.defineProperty(v, 'paused', { value: !playing })
  document.body.append(v)
  return v
}

const view = { width: 1280, height: 800 }
const words = (texts: string[], from = 0) => texts.map((t, i) => ({ id: `l${from + i}`, text: t, start: from + i * 0.5, end: from + i * 0.5 + 0.4 }))

beforeEach(() => {
  document.body.innerHTML = ''
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
})
afterEach(() => vi.restoreAllMocks())

describe('pickVideo', () => {
  it('picks the largest visible video and skips thumbnails', () => {
    video({ left: 0, top: 0, width: 160, height: 90 })
    const big = video({ left: 100, top: 100, width: 800, height: 450 })
    video({ left: 0, top: 600, width: 400, height: 225 })
    expect(pickVideo(document, view)).toBe(big)
  })
  it('prefers a playing video and ignores off-screen ones', () => {
    video({ left: 0, top: 0, width: 800, height: 450 })
    const playing = video({ left: 0, top: 460, width: 480, height: 270 }, true)
    video({ left: 0, top: 2000, width: 1200, height: 700 }, true)
    expect(pickVideo(document, view)).toBe(playing)
  })
  it('returns null without a usable video', () => {
    expect(pickVideo(document, view)).toBeNull()
    const hidden = video({ left: 0, top: 0, width: 800, height: 450 })
    hidden.style.visibility = 'hidden'
    expect(pickVideo(document, view)).toBeNull()
  })
  it('falls back to the viewport', () => {
    expect(targetRect(null, view)).toEqual({ left: 0, top: 0, ...view })
  })
})

describe('CaptionOverlay', () => {
  let now = 0
  const make = (deps = {}) => new CaptionOverlay(document, DEFAULT_SETTINGS, { now: () => now, message: (k, s) => `${k}${s ? `:${s.join(',')}` : ''}`, ...deps })

  it('mounts a closed, click-through host and removes it on unmount', () => {
    const o = make()
    o.mount()
    const host = document.querySelector('opencaptions-overlay') as HTMLElement
    expect(host).toBe(o.host)
    expect(host.shadowRoot).toBeNull() // closed shadow root
    expect(host.style.pointerEvents).toBe('none')
    expect(host.style.zIndex).toBe('2147483647')
    o.unmount()
    expect(document.querySelector('opencaptions-overlay')).toBeNull()
  })

  it('shows model progress and errors in the status pill', () => {
    const o = make()
    o.setStatus({ state: 'loading', progress: 0.42 })
    expect(o.statusText).toBe('overlayLoading:42')
    o.setStatus({ state: 'error', error: 'errModel' })
    expect(o.statusText).toBe('errModel')
    o.setStatus({ state: 'listening' })
    expect(o.statusText).toBe('overlayListening')
    o.addWords(words(['hi']), 1, 'en')
    o.setStatus({ state: 'listening' })
    expect(o.statusText).toBe('')
  })

  it('replays words on the delayed clock and announces the current page', () => {
    const o = make()
    now = 10_000
    o.addWords(words(['আমি', 'আজ', 'বাজারে', 'যাব।']), 3, 'bn')
    expect(o.pageCount).toBeGreaterThan(0)
    o.draw()
    expect(o.spoken).toBe('') // the clock is held back until the first word
    now += 400
    o.draw()
    expect(o.spoken).toContain('আমি')
    now += 3000
    o.draw()
    expect(o.spoken).not.toBe('')
  })

  it('treats page text as text, never HTML', () => {
    const o = make()
    now = 0
    o.addWords([{ id: 'x', text: '<img src=x onerror=alert(1)>', start: 0, end: 0.5 }], 0.6, 'en')
    o.mount()
    now = 600
    o.draw()
    expect(document.querySelector('img')).toBeNull()
    expect(o.spoken).toContain('<img')
    o.unmount()
  })

  it('translates finished pages once and reports the cues', async () => {
    const translate = vi.fn(async (s: string) => `EN(${s})`)
    const onTranslated = vi.fn()
    const o = make({ translate, onTranslated })
    now = 0
    o.addWords(words(['এক।', 'দুই।', 'তিন।']), 2, 'bn')
    o.addWords(words(['চার।'], 2), 3.5, 'bn')
    await Promise.resolve()
    await new Promise((r) => setTimeout(r, 0))
    const asked = translate.mock.calls.map((c) => c[0])
    expect(asked).toContain('এক।')
    expect(new Set(asked).size).toBe(asked.length)
    expect(onTranslated).toHaveBeenCalledWith([expect.objectContaining({ text: 'EN(এক।)', start: 0 })])
  })

  it('maps settings to a brand kit without platform safe zones', () => {
    expect(brandFor({ ...DEFAULT_SETTINGS, size: 1.3, position: 0.18 })).toMatchObject({ scale: 1.3, positionY: 0.18, safeZone: 'none' })
    expect(pageKey({ start: 1.2344 })).toBe(1234)
  })
})
