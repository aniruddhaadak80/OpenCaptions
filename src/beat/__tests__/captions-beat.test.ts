import { describe, expect, it } from 'vitest'
import { getPreset, PRESETS, searchStyles } from '../../captions/presets'
import { DEFAULT_BRAND, type CaptionStyle } from '../../captions/types'
import { buildPages, drawCaptions } from '../../render/captions'
import type { CaptionBeats } from '../sync'

const words = ['Drop', 'the', 'beat', 'now'].map((text, i) => ({ id: `w${i}`, text, start: 0.1 + i * 0.6, end: 0.1 + i * 0.6 + 0.5 }))

/** Records the transform scale in effect at each fillText. */
function scaleCtx() {
  const texts: { text: string; scale: number }[] = []
  let scale = 1
  const stack: number[] = []
  const state: Record<string, unknown> = { filter: 'none', globalAlpha: 1 }
  const ctx = new Proxy(state, {
    get(target, prop: string) {
      switch (prop) {
        case 'save':
          return () => stack.push(scale)
        case 'restore':
          return () => {
            scale = stack.pop() ?? 1
          }
        case 'scale':
          return (x: number) => {
            scale *= x
          }
        case 'fillText':
          return (text: string) => texts.push({ text, scale })
        case 'measureText':
          return (text: string) => ({ width: text.length * 20 })
        case 'createLinearGradient':
          return () => ({ addColorStop: () => undefined })
      }
      if (prop in target) return target[prop]
      return () => undefined
    },
    set(target, prop: string, value) {
      target[prop] = value
      return true
    },
  })
  return { ctx: ctx as unknown as CanvasRenderingContext2D, texts }
}

function wordScale(style: CaptionStyle, time: number, beats?: CaptionBeats, text = 'BEAT'): number {
  const { ctx, texts } = scaleCtx()
  drawCaptions(ctx, { pages: buildPages(words, style), time, style, brand: DEFAULT_BRAND, width: 1080, height: 1920, beats })
  const hit = texts.filter((t) => t.text.toUpperCase() === text)
  return hit[hit.length - 1]?.scale ?? NaN
}

describe('beat-sync caption preset', () => {
  const style = getPreset('beat-sync')

  it('exists, uses the beat animation and is searchable', () => {
    expect(style.id).toBe('beat-sync')
    expect(style.animation.word).toBe('beat')
    expect(PRESETS.filter((p) => p.id === 'beat-sync')).toHaveLength(1)
    expect(searchStyles(PRESETS, 'beat').map((s) => s.id)).toContain('beat-sync')
  })

  it('punches the active word on each beat and settles between beats', () => {
    // "beat" is spoken 1.3..1.8; beats every 0.5 s.
    const beats: CaptionBeats = { times: [0, 0.5, 1, 1.5, 2, 2.5], strength: 1 }
    const onBeat = wordScale(style, 1.52, beats)
    const between = wordScale(style, 1.85 - 0.06, beats)
    expect(onBeat).toBeGreaterThan(between * 1.08)
  })

  it('without music, pulses on the words themselves', () => {
    const atStart = wordScale(style, 1.32)
    const later = wordScale(style, 1.7)
    expect(atStart).toBeGreaterThan(0)
    expect(Number.isFinite(later)).toBe(true)
  })
})

describe('caption pops snapped to the beat (any style)', () => {
  const style = getPreset('hormozi') // pop animation

  it('delays the pop of a word spoken just before a beat until the beat', () => {
    // "beat" starts at 1.3; a beat sits at 1.4 (within 120 ms).
    const beats: CaptionBeats = { times: [1.4], strength: 1 }
    const plain = wordScale(style, 1.38)
    const snapped = wordScale(style, 1.38, beats)
    // Unsnapped the pop is already well under way; snapped it has not started yet.
    expect(snapped).toBeLessThan(plain)
  })

  it('leaves the pop alone when no beat is near', () => {
    const beats: CaptionBeats = { times: [3.9], strength: 1 }
    expect(wordScale(style, 1.5, beats)).toBeCloseTo(wordScale(style, 1.5), 1)
  })

  it('strength 0 is a no-op', () => {
    const beats: CaptionBeats = { times: [1.4], strength: 0 }
    expect(wordScale(style, 1.38, beats)).toBeCloseTo(wordScale(style, 1.38), 5)
  })
})
