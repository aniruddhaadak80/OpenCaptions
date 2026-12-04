import { describe, expect, it } from 'vitest'
import { gifFrameDelayMs } from './gif'
import { GIF_FPS } from './presets'

const total = (frames: number, fps: number) => Array.from({ length: frames }, (_, i) => gifFrameDelayMs(i, fps)).reduce((a, b) => a + b, 0)

describe('GIF frame delays', () => {
  it('keep the GIF as long as the video (regression: 182 frames at 15 fps played 12.74 s instead of 12.13 s)', () => {
    expect(Math.abs(total(182, 15) - (182 / 15) * 1000)).toBeLessThanOrEqual(10)
    expect(Math.abs(total(GIF_FPS * 60, GIF_FPS) - 60_000)).toBeLessThanOrEqual(10)
  })
  it('are whole centiseconds that never drift by more than one', () => {
    for (const fps of [10, 12, 15, 24, 30]) {
      const ds = Array.from({ length: 50 }, (_, i) => gifFrameDelayMs(i, fps))
      for (const d of ds) {
        expect(d % 10).toBe(0)
        expect(Math.abs(d - 1000 / fps)).toBeLessThan(10)
      }
    }
  })
})
