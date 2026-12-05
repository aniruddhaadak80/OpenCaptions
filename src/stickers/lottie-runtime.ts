/**
 * Lottie rendering for stickers and animated emoji. Loaded on demand (dynamic import) the first
 * time a project uses an animated sticker, in the page and in the export worker.
 *
 * Both run the same renderer (ThorVG compiled to WebAssembly, via @lottiefiles/dotlottie-web,
 * MIT) into a fixed-size OffscreenCanvas per animation, and pick frames with `lottieFrame`, so
 * the preview and the exported video draw identical sticker pixels for the same time.
 * The .wasm is self-hosted (no CDN), which the app's Content-Security-Policy requires.
 */
import { DotLottie } from '@lottiefiles/dotlottie-web'
import wasmUrl from '@lottiefiles/dotlottie-web/dotlottie-player.wasm?url'
import { lottieInfo, type LottieInfo } from './lottie-file'
import type { StickerArt } from './art'

/** Raster size of every animation. Big enough for a sticker at 40% of a 1080p frame. */
export const LOTTIE_RASTER = 512

let wasmSet = false

interface Entry {
  player: DotLottie
  canvas: OffscreenCanvas
  info: LottieInfo
  /** Frame currently drawn on `canvas`. */
  frame: number
}

/** A loaded set of animations, drawn by key. */
export class LottieArt implements StickerArt {
  private readonly entries = new Map<string, Entry>()
  private readonly pending = new Map<string, Promise<boolean>>()
  private readonly failed = new Set<string>()
  private disposed = false

  has(key: string): boolean {
    return this.entries.has(key)
  }

  info(key: string): LottieInfo | null {
    return this.entries.get(key)?.info ?? null
  }

  /** Load (once) the animation for `key` from its JSON. Resolves false if it cannot be rendered. */
  load(key: string, json: string): Promise<boolean> {
    if (this.entries.has(key)) return Promise.resolve(true)
    if (this.failed.has(key)) return Promise.resolve(false)
    const running = this.pending.get(key)
    if (running) return running
    const task = this.create(json).then(
      (entry) => {
        this.pending.delete(key)
        if (!entry || this.disposed) {
          entry?.player.destroy()
          if (!entry) this.failed.add(key)
          return false
        }
        this.entries.set(key, entry)
        return true
      },
      () => {
        this.pending.delete(key)
        this.failed.add(key)
        return false
      },
    )
    this.pending.set(key, task)
    return task
  }

  private async create(json: string): Promise<Entry | null> {
    let parsed: unknown
    try {
      parsed = JSON.parse(json)
    } catch {
      return null
    }
    const info = lottieInfo(parsed)
    if (!info) return null
    if (!wasmSet) {
      DotLottie.setWasmUrl(new URL(wasmUrl, self.location.href).href)
      wasmSet = true
    }
    const canvas = new OffscreenCanvas(LOTTIE_RASTER, LOTTIE_RASTER)
    const player = new DotLottie({
      canvas,
      data: json,
      autoplay: false,
      loop: false,
      useFrameInterpolation: true,
      renderConfig: { autoResize: false, devicePixelRatio: 1, freezeOnOffscreen: false },
      layout: { fit: 'contain', align: [0.5, 0.5] },
    })
    const ok = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), 15_000)
      player.addEventListener('load', () => {
        clearTimeout(timer)
        resolve(true)
      })
      player.addEventListener('loadError', () => {
        clearTimeout(timer)
        resolve(false)
      })
    })
    if (!ok) {
      player.destroy()
      return null
    }
    // set_frame skips a redraw when the frame does not change: step off frame 0 and back so the
    // raster really holds frame 0.
    if (info.op - info.ip > 1) player.setFrame(1)
    player.setFrame(0)
    return { player, canvas, info, frame: 0 }
  }

  /**
   * Draw frame `frame` of `key` centred on the context's origin, its longer side `size` px (the
   * animation's aspect ratio is kept). Returns false when the animation is not loaded.
   */
  draw(ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D, key: string, frame: number, size: number): boolean {
    const e = this.entries.get(key)
    if (!e) return false
    if (e.frame !== frame) {
      e.player.setFrame(frame)
      e.frame = frame
    }
    const aspect = e.info.w / e.info.h
    // The raster is square with the animation contained in it; crop the letterbox away.
    const rw = aspect >= 1 ? LOTTIE_RASTER : LOTTIE_RASTER * aspect
    const rh = aspect >= 1 ? LOTTIE_RASTER / aspect : LOTTIE_RASTER
    // `size` is the longer side, like an emoji's em box.
    const w = aspect >= 1 ? size : size * aspect
    const h = aspect >= 1 ? size / aspect : size
    ctx.drawImage(e.canvas, (LOTTIE_RASTER - rw) / 2, (LOTTIE_RASTER - rh) / 2, rw, rh, -w / 2, -h / 2, w, h)
    return true
  }

  /** Drop animations whose keys are not in `keep`. */
  prune(keep: ReadonlySet<string>): void {
    for (const [k, e] of this.entries) {
      if (keep.has(k)) continue
      e.player.destroy()
      this.entries.delete(k)
    }
    for (const k of this.failed) if (!keep.has(k)) this.failed.delete(k)
  }

  dispose(): void {
    this.disposed = true
    for (const e of this.entries.values()) e.player.destroy()
    this.entries.clear()
    this.failed.clear()
  }
}

/**
 * Load every animation in `sources` (key → JSON). An animation that cannot be rendered (bad file,
 * WebAssembly unavailable) is left out and listed in `failed`: the renderers then draw the
 * sticker's emoji glyph instead, so an export never fails because of a sticker.
 */
export async function createLottieArt(sources: Record<string, string>): Promise<{ art: LottieArt; failed: string[] }> {
  const art = new LottieArt()
  const keys = Object.keys(sources)
  const ok = await Promise.all(keys.map((k) => art.load(k, sources[k]).catch(() => false)))
  return { art, failed: keys.filter((_, i) => !ok[i]) }
}
