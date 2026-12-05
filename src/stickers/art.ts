import type { LottieInfo } from './lottie-file'

/**
 * What the caption and overlay renderers need to draw animated stickers. Implemented by
 * `LottieArt` (lottie-runtime.ts), which is loaded lazily so the renderers never pull the
 * WebAssembly player into the main bundle.
 */
export interface StickerArt {
  /** Timing of a loaded animation, or null while it is loading / unavailable. */
  info(key: string): LottieInfo | null
  /** Draw `frame` centred on the origin with its longer side `size` px. False if not loaded. */
  draw(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, key: string, frame: number, size: number): boolean
}
