import { GIFEncoder, applyPalette, quantize } from 'gifenc'
import type { FrameSink } from './webcodecs'

/**
 * Animated GIF writer (gifenc, pure JS, runs in the worker). Each frame gets its own
 * 256-colour palette, which keeps caption colours clean on gradients.
 */
export function createGifSink(width: number, height: number, fps: number, ctx: OffscreenCanvasRenderingContext2D): FrameSink {
  const gif = GIFEncoder({ initialCapacity: width * height * 4 })
  let frame = 0
  return {
    description: 'gif',
    async addFrame() {
      const { data } = ctx.getImageData(0, 0, width, height)
      const palette = quantize(data, 256, { format: 'rgb565' })
      const index = applyPalette(data, palette, 'rgb565')
      gif.writeFrame(index, width, height, { palette, delay: gifFrameDelayMs(frame++, fps), repeat: 0 })
    },
    async finish() {
      gif.finish()
      const bytes = gif.bytesView()
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
    },
    async cancel() {
      /* nothing held */
    },
  }
}

/**
 * GIF frame delays are whole centiseconds, so a constant 1/fps delay drifts (15 fps → 7 cs, a GIF
 * 5% longer than the video). Spread the rounding over the frames instead: the delay of frame `i`
 * is the step between the rounded start times of frames i and i + 1, so the total length stays
 * within 10 ms of frames / fps. Returned in ms (a multiple of 10), as gifenc expects.
 */
export function gifFrameDelayMs(index: number, fps: number): number {
  const cs = (i: number) => Math.round((i * 100) / fps)
  return (cs(index + 1) - cs(index)) * 10
}
