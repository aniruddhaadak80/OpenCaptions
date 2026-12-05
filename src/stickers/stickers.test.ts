import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_OVERLAYS, emojiEnabled, hasOverlays, resolveOverlays, type Sticker } from '../captions/overlays'
import { NOTO_ANIMATED, animatedByCode, animatedFor, customKey, notoKey, notoUrl, parseLottieKey } from './catalog'
import { LottieImportError, MAX_LOTTIE_BYTES, lottieDuration, lottieFrame, lottieInfo, sanitizeLottie, type LottieAsset } from './lottie-file'
import { collectLottie, emojiKeys, isLottieSources, lottieJson, neededKeys, stickerKeys } from './sources'
import { MAX_STICKER, MIN_STICKER, handlePoints, hitHandle, rotationFromPoint, sizeFromPoint, stickerBox } from './handles'
import type { CaptionPage } from '../engine/types'

const NOTO_DIR = join(__dirname, '../../public/stickers/noto')

const minimal = (extra: Record<string, unknown> = {}) => ({ v: '5.7.0', fr: 30, ip: 0, op: 60, w: 200, h: 100, layers: [], ...extra })
const PNG = 'data:image/png;base64,iVBORw0KGgo='

function sticker(over: Partial<Sticker> = {}): Sticker {
  return { id: 's1', content: '🔥', x: 0.5, y: 0.5, size: 0.2, start: 1, end: 3, animation: 'pop', ...over }
}

function page(words: string[]): CaptionPage {
  return {
    start: 0,
    end: 2,
    lines: [],
    words: words.map((text, i) => ({ id: `w${i}`, text, start: i * 0.2, end: i * 0.2 + 0.2 })),
  } as unknown as CaptionPage
}

describe('lottie-file: lottieInfo', () => {
  it('reads the header of a valid animation', () => {
    expect(lottieInfo(minimal())).toEqual({ fr: 30, ip: 0, op: 60, w: 200, h: 100 })
  })
  it.each([
    ['not an object', 'x'],
    ['array', []],
    ['zero fps', minimal({ fr: 0 })],
    ['op before ip', minimal({ ip: 10, op: 5 })],
    ['huge width', minimal({ w: 100_000 })],
    ['no layers', { ...minimal(), layers: undefined }],
    ['NaN', minimal({ fr: Number.NaN })],
  ])('rejects %s', (_, v) => expect(lottieInfo(v)).toBeNull())
})

describe('lottie-file: sanitizeLottie (security)', () => {
  it('keeps a clean file and minifies it', () => {
    const r = sanitizeLottie(JSON.stringify(minimal(), null, 2))
    expect(r.expressionsRemoved).toBe(0)
    expect(r.json).not.toContain('\n')
    expect(r.info.fr).toBe(30)
  })
  it('rejects non-JSON and non-Lottie input', () => {
    expect(() => sanitizeLottie('<svg/>')).toThrowError(expect.objectContaining({ code: 'not-json' }))
    expect(() => sanitizeLottie('{"a":1}')).toThrowError(expect.objectContaining({ code: 'not-lottie' }))
  })
  it('rejects files over the size cap', () => {
    const big = JSON.stringify(minimal({ nm: 'x'.repeat(MAX_LOTTIE_BYTES + 10) }))
    expect(() => sanitizeLottie(big)).toThrowError(expect.objectContaining({ code: 'too-big' }))
    expect(() => sanitizeLottie(' '.repeat(MAX_LOTTIE_BYTES * 2 + 1))).toThrowError(LottieImportError)
  })
  it('strips expressions everywhere, including nested precomps', () => {
    const anim = minimal({
      layers: [{ ty: 4, ks: { o: { a: 0, k: 100, x: 'eval("alert(1)")' }, r: { a: 0, k: 0 } } }],
      assets: [{ id: 'c', layers: [{ ty: 4, ks: { p: { a: 1, k: [0, 0], x: 'wiggle(1,2)' } } }] }],
    })
    const r = sanitizeLottie(JSON.stringify(anim))
    expect(r.expressionsRemoved).toBe(2)
    expect(r.json).not.toContain('eval')
    expect(r.json).not.toContain('wiggle')
  })
  it.each([
    ['an http image', 'https://evil.example/x.png'],
    ['a protocol-relative image', '//evil.example/x.png'],
    ['a relative file', 'images/img_0.png'],
    ['an embedded SVG', 'data:image/svg+xml;base64,PHN2Zz48c2NyaXB0Lz48L3N2Zz4='],
    ['embedded audio', 'data:audio/mp3;base64,AAAA'],
    ['a javascript: URL', 'javascript:alert(1)'],
  ])('rejects %s asset', (_, p) => {
    const anim = minimal({ assets: [{ id: 'i', w: 10, h: 10, u: '', p }] })
    expect(() => sanitizeLottie(JSON.stringify(anim))).toThrowError(expect.objectContaining({ code: 'external-assets' }))
  })
  it('keeps embedded raster images and clears their folder', () => {
    const anim = minimal({ assets: [{ id: 'i', w: 10, h: 10, u: 'images/', p: PNG, e: 0 }] })
    const out = JSON.parse(sanitizeLottie(JSON.stringify(anim)).json)
    expect(out.assets[0]).toMatchObject({ p: PNG, u: '', e: 1 })
  })
  it('drops web font links', () => {
    const anim = minimal({ fonts: { list: [{ fName: 'X', fFamily: 'X', fPath: 'https://evil.example/f.css', origin: 1 }] } })
    const out = sanitizeLottie(JSON.stringify(anim)).json
    expect(out).not.toContain('evil.example')
  })
  it('rejects absurdly deep nesting', () => {
    let deep: unknown = 1
    for (let i = 0; i < 400; i++) deep = [deep]
    expect(() => sanitizeLottie(JSON.stringify(minimal({ meta: deep })))).toThrowError(LottieImportError)
  })
  it('accepts every bundled Noto file unchanged in timing', () => {
    for (const a of NOTO_ANIMATED) {
      const text = readFileSync(join(NOTO_DIR, `${a.code}.json`), 'utf8')
      const r = sanitizeLottie(text)
      expect(r.info.op).toBeGreaterThan(r.info.ip)
    }
  })
})

describe('lottie-file: timing', () => {
  const info = { fr: 30, ip: 0, op: 60, w: 1, h: 1 }
  it('computes duration', () => expect(lottieDuration(info)).toBe(2))
  it('loops by default', () => {
    expect(lottieFrame(info, 0)).toBe(0)
    expect(lottieFrame(info, 1)).toBe(30)
    expect(lottieFrame(info, 2.5)).toBeCloseTo(15)
  })
  it('holds the last frame when not looping', () => expect(lottieFrame(info, 10, { loop: false })).toBe(59))
  it('applies speed and clamps negatives', () => {
    expect(lottieFrame(info, 0.5, { speed: 2 })).toBe(30)
    expect(lottieFrame(info, -1)).toBe(0)
    expect(lottieFrame(info, 0.5, { speed: -3 })).toBe(15)
  })
  it('is deterministic (preview and export pick the same frame)', () => {
    for (let t = 0; t < 5; t += 0.137) expect(lottieFrame(info, t)).toBe(lottieFrame(info, t))
  })
})

describe('catalog', () => {
  it('has a bundled file for every entry and no stray files', () => {
    const files = new Set(readdirSync(NOTO_DIR).filter((f) => f.endsWith('.json')))
    for (const a of NOTO_ANIMATED) expect(files.has(`${a.code}.json`), a.code).toBe(true)
    expect(files.size).toBe(NOTO_ANIMATED.length)
    expect(new Set(NOTO_ANIMATED.map((a) => a.code)).size).toBe(NOTO_ANIMATED.length)
  })
  it('matches emoji with or without variation selector', () => {
    expect(animatedFor('❤')?.code).toBe('2764_fe0f')
    expect(animatedFor('❤️')?.code).toBe('2764_fe0f')
    expect(animatedFor('🦄')).toBeNull()
    expect(animatedByCode('1f525')?.emoji).toBe('🔥')
  })
  it('parses keys strictly', () => {
    expect(parseLottieKey(notoKey('1f525'))).toEqual({ kind: 'noto', code: '1f525' })
    expect(parseLottieKey('noto:../../etc/passwd')).toBeNull()
    expect(parseLottieKey('noto:ffff')).toBeNull()
    expect(parseLottieKey(customKey('abc_1-2'))).toEqual({ kind: 'custom', id: 'abc_1-2' })
    expect(parseLottieKey('lottie:a/b')).toBeNull()
    expect(parseLottieKey('lottie:')).toBeNull()
    expect(parseLottieKey('http://x')).toBeNull()
  })
  it('builds URLs under the base path', () => {
    expect(notoUrl('1f525', '/OpenCaptions/')).toBe('/OpenCaptions/stickers/noto/1f525.json')
    expect(notoUrl('1f525', '/x')).toBe('/x/stickers/noto/1f525.json')
  })
})

describe('sources', () => {
  const asset: LottieAsset = { id: 'a1', name: 'wave', json: JSON.stringify(minimal()), fr: 30, ip: 0, op: 60, w: 200, h: 100 }
  it('collects sticker keys, ignoring malformed ones', () => {
    const keys = stickerKeys({ stickers: [sticker({ lottie: 'noto:1f525' }), sticker({ lottie: 'lottie:a1' }), sticker({ lottie: 'noto:bad' }), sticker()] })
    expect([...keys].sort()).toEqual(['lottie:a1', 'noto:1f525'])
  })
  it('finds keyword emoji with animations, honouring per-word overrides', () => {
    const pages = [page(['fire', 'rocket', 'hello'])]
    const auto = emojiKeys(pages, {}, true)
    expect(auto.has('noto:1f525')).toBe(true)
    expect(auto.has('noto:1f680')).toBe(true)
    expect(emojiKeys(pages, {}, false).size).toBe(0)
    // '' removes the emoji on one word; an explicit emoji wins even with style emoji off.
    expect(emojiKeys(pages, { w0: { emoji: '' } }, true).has('noto:1f525')).toBe(false)
    expect(emojiKeys(pages, { w2: { emoji: '💡' } }, false)).toEqual(new Set(['noto:1f4a1']))
  })
  it('needs emoji animations only with captions and animatedEmoji on', () => {
    const base = { overlays: { stickers: [] }, pages: [page(['fire'])], meta: {}, styleEmoji: true }
    expect(neededKeys({ ...base, animatedEmoji: true, captions: true }).size).toBe(1)
    expect(neededKeys({ ...base, animatedEmoji: false, captions: true }).size).toBe(0)
    expect(neededKeys({ ...base, animatedEmoji: true, captions: false }).size).toBe(0)
  })
  it('re-sanitises imported JSON and skips what cannot load', async () => {
    const dirty: LottieAsset = { ...asset, id: 'd', json: JSON.stringify(minimal({ layers: [{ ks: { o: { k: 1, x: 'boom()' } } }] })) }
    const evil: LottieAsset = { ...asset, id: 'e', json: JSON.stringify(minimal({ assets: [{ id: 'i', p: 'https://x/y.png' }] })) }
    const o = { lottie: [asset, dirty, evil] }
    expect(await lottieJson('lottie:d', o, '/')).not.toContain('boom')
    await expect(lottieJson('lottie:e', o, '/')).rejects.toThrow()
    await expect(lottieJson('lottie:missing', o, '/')).rejects.toThrow()
    const got = await collectLottie(['lottie:a1', 'lottie:e', 'lottie:missing'], o, '/')
    expect(Object.keys(got)).toEqual(['lottie:a1'])
  })
  it('validates worker messages', () => {
    expect(isLottieSources({ 'noto:1f525': '{}' })).toBe(true)
    expect(isLottieSources({ 'noto:../x': '{}' })).toBe(false)
    expect(isLottieSources({ 'noto:1f525': 1 })).toBe(false)
    expect(isLottieSources([])).toBe(false)
    expect(isLottieSources(null)).toBe(false)
    expect(isLottieSources({ 'lottie:a': 'x'.repeat(MAX_LOTTIE_BYTES + 1) })).toBe(false)
    const many: Record<string, string> = {}
    for (let i = 0; i < 200; i++) many[`lottie:a${i}`] = '{}'
    expect(isLottieSources(many)).toBe(false)
  })
})

describe('handles', () => {
  const W = 1000
  const H = 500
  it('builds the selection box from the shorter side', () => {
    const b = stickerBox(sticker({ x: 0.5, y: 0.5, size: 0.2, rotate: 90 }), W, H)
    expect(b).toMatchObject({ cx: 500, cy: 250, half: 60 })
    expect(b.rot).toBeCloseTo(Math.PI / 2)
  })
  it('hits the scale and rotate handles', () => {
    const s = sticker({ x: 0.5, y: 0.5, size: 0.2 })
    const h = handlePoints(stickerBox(s, W, H))
    expect(hitHandle(s, W, H, h.scale.x, h.scale.y, 8)).toBe('scale')
    expect(hitHandle(s, W, H, h.rotate.x, h.rotate.y, 8)).toBe('rotate')
    expect(hitHandle(s, W, H, 500, 250, 8)).toBeNull()
  })
  it('follows the pointer for size and clamps it', () => {
    const s = sticker({ x: 0.5, y: 0.5, size: 0.2 })
    const h = handlePoints(stickerBox(s, W, H))
    expect(sizeFromPoint(s, W, H, h.scale.x, h.scale.y)).toBeCloseTo(0.2)
    expect(sizeFromPoint(s, W, H, 500, 250)).toBe(MIN_STICKER)
    expect(sizeFromPoint(s, W, H, 5000, 5000)).toBe(MAX_STICKER)
  })
  it('rotates and snaps to 15° steps', () => {
    const s = sticker({ x: 0.5, y: 0.5 })
    expect(rotationFromPoint(s, W, H, 500, 100)).toBe(0) // straight up
    expect(rotationFromPoint(s, W, H, 700, 250)).toBe(90) // right
    expect(rotationFromPoint(s, W, H, 500 + 100 * Math.sin((47 * Math.PI) / 180), 250 - 100 * Math.cos((47 * Math.PI) / 180))).toBe(45)
    expect(rotationFromPoint(s, W, H, 500 + 100 * Math.sin((37 * Math.PI) / 180), 250 - 100 * Math.cos((37 * Math.PI) / 180))).toBeCloseTo(37, 0)
  })
})

describe('overlay defaults', () => {
  it('fills sticker / emoji settings for old projects', () => {
    const o = resolveOverlays(undefined)
    expect(o.lottie).toEqual([])
    expect(o.autoEmoji).toBe('style')
    expect(o.animatedEmoji).toBe(false)
    expect(DEFAULT_OVERLAYS.animatedEmoji).toBe(false)
  })
  it('rejects unknown values', () => {
    const o = resolveOverlays({ autoEmoji: 'yes' as never, animatedEmoji: 'true' as never })
    expect(o.autoEmoji).toBe('style')
    expect(o.animatedEmoji).toBe(false)
  })
  it('lets the keyword toggle override the style', () => {
    expect(emojiEnabled(undefined, true)).toBe(true)
    expect(emojiEnabled({ autoEmoji: 'off' }, true)).toBe(false)
    expect(emojiEnabled({ autoEmoji: 'on' }, false)).toBe(true)
  })
  it('counts stickers as overlays', () => {
    expect(hasOverlays({ stickers: [sticker({ lottie: 'noto:1f525' })] })).toBe(true)
    expect(hasOverlays({})).toBe(false)
  })
})
