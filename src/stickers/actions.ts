import { t, type MessageKey } from '../i18n'
import { toast } from '../app/toast'
import { resolveOverlays, type Overlays, type Sticker } from '../captions/overlays'
import { newId } from '../state/project'
import { getProject, setUi, uiStore, updateProject } from '../state/store'
import { animatedFor, customKey, notoKey, parseLottieKey } from './catalog'
import { LottieImportError, MAX_LOTTIE_ASSETS, sanitizeLottie, type LottieAsset } from './lottie-file'
import { MAX_STICKER, MIN_STICKER } from './handles'

/** Shortest sticker, in seconds. */
export const MIN_STICKER_SEC = 0.3

export function patchOverlays(fn: (o: Overlays) => Overlays, key?: string): void {
  updateProject((p) => ({ ...p, overlays: fn(resolveOverlays(p.overlays)) }), { key })
}

export function updateSticker(id: string, patch: Partial<Sticker>, key?: string): void {
  patchOverlays((o) => ({ ...o, stickers: o.stickers.map((s) => (s.id === id ? { ...s, ...patch } : s)) }), key)
}

/** Remove a sticker, and an imported Lottie file no other sticker uses. */
export function removeSticker(id: string): void {
  patchOverlays((o) => {
    const stickers = o.stickers.filter((s) => s.id !== id)
    const used = new Set(stickers.map((s) => s.lottie).filter(Boolean))
    return { ...o, stickers, lottie: o.lottie.filter((a) => used.has(customKey(a.id))) }
  })
  if (uiStore.get().stickerId === id) setUi({ stickerId: null })
}

/**
 * Drop a sticker at the playhead and select it. `lottie` is a `noto:` / `lottie:` key; a bare
 * emoji that has a bundled animation gets it when `animated` is set.
 */
export function addSticker(content: string, opts: { lottie?: string; animated?: boolean; length?: number } = {}): string {
  const id = newId()
  const p0 = uiStore.get().time
  let lottie = opts.lottie
  if (!lottie && opts.animated) {
    const a = animatedFor(content)
    if (a) lottie = notoKey(a.code)
  }
  updateProject((p) => {
    const o = resolveOverlays(p.overlays)
    const dur = p.media?.duration ?? 0
    const start = Math.max(0, Math.min(p0, Math.max(0, dur - 0.2)))
    const n = o.stickers.length
    const length = opts.length ?? 2.5
    const sticker: Sticker = {
      id,
      content,
      x: 0.5 + ((n % 3) - 1) * 0.18,
      y: 0.32,
      size: 0.16,
      start,
      end: dur > 0 ? Math.min(dur, start + length) : start + length,
      animation: 'pop',
      ...(lottie ? { lottie } : {}),
    }
    return { ...p, overlays: { ...o, stickers: [...o.stickers, sticker] } }
  })
  setUi({ stickerId: id })
  return id
}

/** Move or trim a sticker on the timeline (source seconds, clamped to the video). */
export function moveSticker(id: string, edge: 'move' | 'start' | 'end', delta: number, base: { start: number; end: number }): void {
  const dur = getProject()?.media?.duration ?? Infinity
  let { start, end } = base
  if (edge === 'move') {
    const len = end - start
    start = Math.max(0, Math.min(dur - len, start + delta))
    end = start + len
  } else if (edge === 'start') start = Math.max(0, Math.min(end - MIN_STICKER_SEC, start + delta))
  else end = Math.min(dur, Math.max(start + MIN_STICKER_SEC, end + delta))
  updateSticker(id, { start, end }, `sticker-time-${id}`)
}

/** Nudge size (keyboard / buttons). */
export function resizeSticker(id: string, factor: number): void {
  const s = resolveOverlays(getProject()?.overlays).stickers.find((x) => x.id === id)
  if (s) updateSticker(id, { size: Math.min(MAX_STICKER, Math.max(MIN_STICKER, s.size * factor)) }, `sticker-size-${id}`)
}

/** Copy a sticker 0.5 s later and select the copy. */
export function duplicateSticker(id: string): void {
  const s = resolveOverlays(getProject()?.overlays).stickers.find((x) => x.id === id)
  if (!s) return
  const copy: Sticker = { ...s, id: newId(), x: Math.min(0.95, s.x + 0.05), y: Math.min(0.95, s.y + 0.05) }
  patchOverlays((o) => ({ ...o, stickers: [...o.stickers, copy] }))
  setUi({ stickerId: copy.id })
}

/** Import a Lottie .json file as a new sticker at the playhead. Shows a toast on failure. */
export async function importLottieFile(file: File): Promise<string | null> {
  try {
    if (file.size > 3_000_000) throw new LottieImportError('too-big', 'too big')
    const { json, info, expressionsRemoved } = sanitizeLottie(await file.text())
    const o = resolveOverlays(getProject()?.overlays)
    if (o.lottie.length >= MAX_LOTTIE_ASSETS) {
      toast(t('sticker.import.limit', { n: MAX_LOTTIE_ASSETS }), { kind: 'error' })
      return null
    }
    const asset: LottieAsset = { id: newId(), name: file.name.replace(/\.json$/i, '').slice(0, 60) || 'Lottie', json, ...info }
    patchOverlays((x) => ({ ...x, lottie: [...x.lottie, asset] }))
    const length = Math.min(6, Math.max(1, (info.op - info.ip) / info.fr))
    const id = addSticker('✨', { lottie: customKey(asset.id), length })
    toast(expressionsRemoved ? t('sticker.import.doneExpr', { name: asset.name }) : t('sticker.import.done', { name: asset.name }), { kind: 'success' })
    return id
  } catch (e) {
    const code = e instanceof LottieImportError ? e.code : 'not-lottie'
    toast(t(`sticker.import.error.${code}` as MessageKey), { kind: 'error' })
    return null
  }
}

/** Name of a sticker for lists and screen readers. */
export function stickerLabel(s: Sticker, o: Pick<Overlays, 'lottie'>): string {
  const k = s.lottie ? parseLottieKey(s.lottie) : null
  if (k?.kind === 'custom') return o.lottie.find((a) => a.id === k.id)?.name ?? 'Lottie'
  return s.content
}
