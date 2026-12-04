import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_OVERLAYS } from '../captions/overlays'
import { createProject } from '../state/project'
import { getProject, loadProject, undo, useHistoryState } from '../state/store'
import { faceSamples, runAutoPlace } from './auto-place'
import { applyScript, clearScriptMarks, scriptMarkCounts } from '../script-align/actions'
import { renderHook } from '@testing-library/react'

/** A 2D context good enough for layout: fixed-width glyphs, every draw a no-op. */
function fakeCtx() {
  const state: Record<string, unknown> = {}
  return new Proxy(state, {
    get(target, prop: string) {
      if (prop === 'measureText') return (t: string) => ({ width: t.length * 30 })
      if (prop === 'createLinearGradient') return () => ({ addColorStop: () => undefined })
      if (prop in target) return target[prop]
      return () => undefined
    },
    set(target, prop: string, value) {
      target[prop] = value
      return true
    },
  })
}

const words = 'This is how you grow money fast every single day'.split(' ').map((text, i) => ({ id: `w${i}`, text, start: i * 0.4, end: i * 0.4 + 0.35 }))

function open(over: Partial<ReturnType<typeof createProject>> = {}) {
  const p = createProject({ name: 'a.mp4', type: 'video/mp4', size: 1, width: 1080, height: 1920, duration: 5 })
  loadProject({ ...p, words, ...over, reframe: { ...p.reframe, aspect: '9:16' } })
}

beforeEach(() => {
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      getContext() {
        return fakeCtx()
      }
    },
  )
})
afterEach(() => vi.unstubAllGlobals())

describe('runAutoPlace', () => {
  it('moves captions out of the bottom UI in one undoable step', () => {
    open()
    const before = getProject()!
    const p0 = { ...before, brand: { ...before.brand, positionY: 0.86, safeZone: 'reels' as const } }
    loadProject(p0)
    const r = runAutoPlace()
    expect(r.moved).toBe(true)
    expect(r.captions).toBe(true)
    const y = getProject()!.brand.positionY
    expect(y).toBeLessThan(1 - 672 / 1920)
    expect(y).toBeGreaterThan(0.4)
    const { result } = renderHook(() => useHistoryState())
    expect(result.current.canUndo).toBe(true)
    undo()
    expect(getProject()!.brand.positionY).toBe(0.86)
  })

  it('reports already-clear placements without an undo step', () => {
    open()
    const p = getProject()!
    loadProject({ ...p, brand: { ...p.brand, positionY: 0.5, safeZone: 'reels' } })
    const r = runAutoPlace()
    expect(r.moved).toBe(false)
    expect(renderHook(() => useHistoryState()).result.current.canUndo).toBe(false)
  })

  it('picks the all-platforms box when no platform is set, and skips landscape output', () => {
    open()
    const p = getProject()!
    loadProject({ ...p, brand: { ...p.brand, safeZone: 'none', positionY: 0.9 } })
    runAutoPlace()
    expect(getProject()!.brand.safeZone).toBe('universal')
    loadProject({ ...p, reframe: { ...p.reframe, aspect: '16:9' } })
    expect(runAutoPlace().notPortrait).toBe(true)
  })

  it('nudges the hook title out of the top bar and keeps it off the face', () => {
    open({
      overlays: { ...DEFAULT_OVERLAYS, title: { ...DEFAULT_OVERLAYS.title, enabled: true, text: 'Watch this', y: 0.08 } },
      fx: {
        zoom: { enabled: false, intensity: 0.5 },
        faceTrack: true,
        sfx: { enabled: false, volume: 0.5 },
        // A face at the top-middle of the frame for the whole clip.
        track: { points: [{ t: 0, x: 0.5, y: 0.3 }], coverage: 1, fps: 3, faces: [0, 1, 2, 3].map((t) => ({ t, x: 0.5, y: 0.3, size: 0.12, score: 0.9 })) },
      } as never,
    })
    expect(faceSamples(getProject()!)).toHaveLength(4)
    const r = runAutoPlace()
    expect(r.title).toBe(true)
    expect(r.faces).toBeGreaterThan(0)
    const ty = getProject()!.overlays!.title.y * 1920
    // Below the 288 px top bar (universal) and not over the face (0.3 ± 0.075 of the height).
    expect(ty).toBeGreaterThan(288)
    const faceTop = 0.3 * 1920 - 0.12 * 1.25 * 1920 * 0.5
    const faceBottom = 0.3 * 1920 + 0.12 * 1.25 * 1920 * 0.5
    expect(ty < faceTop - 20 || ty > faceBottom + 20).toBe(true)
  })
})

describe('applyScript (editor action)', () => {
  it('applies the script as one undoable edit and records it on the project', () => {
    open()
    const stats = applyScript('This is how YOU grow money fast, every single day!', { lineBreaks: false })
    expect(stats?.matched).toBe(10)
    const p = getProject()!
    expect(p.words.map((w) => w.text).join(' ')).toBe('This is how YOU grow money fast, every single day!')
    expect(p.words.map((w) => w.id)).toEqual(words.map((w) => w.id))
    expect(p.script?.text).toContain('YOU')
    undo()
    expect(getProject()!.words.map((w) => w.text).join(' ')).toBe(words.map((w) => w.text).join(' '))
  })

  it('marks ad-libs and lets the user clear the marks', () => {
    open()
    applyScript('This is how you grow money')
    expect(scriptMarkCounts(getProject()!.words)).toEqual({ low: 0, adlib: 4 })
    clearScriptMarks()
    expect(scriptMarkCounts(getProject()!.words)).toEqual({ low: 0, adlib: 0 })
  })

  it('does nothing without words or script', () => {
    open({ words: [] })
    expect(applyScript('hello')).toBeNull()
    open()
    expect(applyScript('   ')).toBeNull()
  })
})
