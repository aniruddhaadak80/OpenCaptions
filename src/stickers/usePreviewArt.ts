import { useEffect, useRef, type RefObject } from 'react'
import type { CaptionPage } from '../engine/types'
import { resolveOverlays } from '../captions/overlays'
import { useProject } from '../state/store'
import type { StickerArt } from './art'
import type { LottieArt } from './lottie-runtime'
import { lottieJson, neededKeys } from './sources'

let runtime: Promise<typeof import('./lottie-runtime')> | null = null
/** The Lottie player module, fetched the first time a project needs it. */
export function loadLottieRuntime(): Promise<typeof import('./lottie-runtime')> {
  runtime ??= import('./lottie-runtime').catch((e) => {
    runtime = null
    throw e
  })
  return runtime
}

/**
 * The preview's animated-sticker renderer. Nothing is downloaded until a sticker or keyword
 * emoji needs an animation; until one loads, the renderers draw the emoji glyph instead.
 */
export function usePreviewArt(pages: readonly CaptionPage[], styleEmoji: boolean): RefObject<StickerArt | null> {
  const ref = useRef<LottieArt | null>(null)
  const overlays = useProject((p) => p.overlays)
  const meta = useProject((p) => p.meta)
  useEffect(() => {
    const o = resolveOverlays(overlays)
    const keys = neededKeys({ overlays: o, pages, meta, styleEmoji, animatedEmoji: o.animatedEmoji, captions: true })
    ref.current?.prune(keys)
    if (!keys.size) return
    let cancelled = false
    void loadLottieRuntime()
      .then(({ LottieArt }) => {
        if (cancelled) return
        const art = (ref.current ??= new LottieArt())
        for (const k of keys)
          lottieJson(k, o, import.meta.env.BASE_URL)
            .then((json) => (cancelled ? undefined : art.load(k, json)))
            .catch((e) => console.warn('[stickers] animation unavailable:', k, (e as Error).message))
      })
      .catch((e) => console.warn('[stickers] Lottie player failed to load:', (e as Error).message))
    return () => {
      cancelled = true
    }
  }, [overlays, pages, meta, styleEmoji])
  useEffect(
    () => () => {
      ref.current?.dispose()
      ref.current = null
    },
    [],
  )
  return ref
}
