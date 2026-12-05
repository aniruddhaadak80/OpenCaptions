import type { CaptionPage } from '../engine/types'
import type { WordMeta } from '../captions/types'
import type { Overlays } from '../captions/overlays'
import { emojiFor } from '../captions/emoji'
import { animatedFor, notoKey, notoUrl, parseLottieKey } from './catalog'
import { MAX_LOTTIE_ASSETS, MAX_LOTTIE_BYTES, sanitizeLottie, type LottieAsset } from './lottie-file'

/** Lottie keys the stickers use. */
export function stickerKeys(o: Pick<Overlays, 'stickers'> | null | undefined): Set<string> {
  const out = new Set<string>()
  for (const s of o?.stickers ?? []) if (s.lottie && parseLottieKey(s.lottie)) out.add(s.lottie)
  return out
}

/** Noto keys of the keyword emoji the captions can show (same rule as drawCaptions). */
export function emojiKeys(pages: readonly CaptionPage[], meta: Readonly<Record<string, WordMeta>>, styleEmoji: boolean): Set<string> {
  const out = new Set<string>()
  for (const pg of pages)
    for (const w of pg.words) {
      const m = meta[w.id]?.emoji
      const e = m === '' ? null : (m ?? (styleEmoji ? emojiFor(w.text) : null))
      const a = e ? animatedFor(e) : null
      if (a) out.add(notoKey(a.code))
    }
  return out
}

/** Every animation a render needs. */
export function neededKeys(input: {
  overlays?: Pick<Overlays, 'stickers'> | null
  pages: readonly CaptionPage[]
  meta: Readonly<Record<string, WordMeta>>
  styleEmoji: boolean
  animatedEmoji: boolean
  captions: boolean
}): Set<string> {
  const out = stickerKeys(input.overlays)
  if (input.captions && input.animatedEmoji) for (const k of emojiKeys(input.pages, input.meta, input.styleEmoji)) out.add(k)
  return out
}

const notoCache = new Map<string, Promise<string>>()
/** Imported files are re-checked once per asset object: a project file from disk may not have come through the importer. */
const checked = new WeakMap<LottieAsset, string>()

function checkedJson(a: LottieAsset): string {
  let json = checked.get(a)
  if (json === undefined) {
    json = sanitizeLottie(a.json).json
    checked.set(a, json)
  }
  return json
}

/** The Lottie JSON for a key: bundled Noto files are fetched (and cached), imported ones come from the project. */
export function lottieJson(key: string, o: Pick<Overlays, 'lottie'> | null | undefined, base: string): Promise<string> {
  const k = parseLottieKey(key)
  if (!k) return Promise.reject(new Error(`Unknown sticker ${key}`))
  if (k.kind === 'custom') {
    const a = o?.lottie?.find((x) => x.id === k.id)
    if (!a) return Promise.reject(new Error(`Missing Lottie file ${k.id}`))
    try {
      return Promise.resolve(checkedJson(a))
    } catch (e) {
      return Promise.reject(e instanceof Error ? e : new Error(String(e)))
    }
  }
  let p = notoCache.get(k.code)
  if (!p) {
    p = fetch(notoUrl(k.code, base)).then(async (r) => {
      if (!r.ok) throw new Error(`Sticker ${k.code}: HTTP ${r.status}`)
      return r.text()
    })
    p.catch(() => notoCache.delete(k.code))
    notoCache.set(k.code, p)
  }
  return p
}

/** JSON for every key that could be loaded; a missing one is skipped (its sticker falls back to the emoji glyph). */
export async function collectLottie(keys: Iterable<string>, o: Pick<Overlays, 'lottie'> | null | undefined, base: string): Promise<Record<string, string>> {
  const list = [...keys]
  const texts = await Promise.allSettled(list.map((k) => lottieJson(k, o, base)))
  const out: Record<string, string> = {}
  list.forEach((k, i) => {
    const r = texts[i]
    if (r.status === 'fulfilled') out[k] = r.value
  })
  return out
}

/** Shape check for the Lottie sources posted to the export worker. */
export function isLottieSources(v: unknown): v is Record<string, string> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false
  const entries = Object.entries(v)
  // Bundled emoji + imported files, with headroom.
  if (entries.length > MAX_LOTTIE_ASSETS + 64) return false
  return entries.every(([k, json]) => parseLottieKey(k) !== null && typeof json === 'string' && json.length <= MAX_LOTTIE_BYTES)
}
