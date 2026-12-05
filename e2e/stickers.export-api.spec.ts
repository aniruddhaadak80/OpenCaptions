import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Animated stickers, animated keyword emoji and imported Lottie through the real export pipeline (dev
 * server, like export-api.spec.ts): the OffscreenCanvas worker must draw the same pixels as the main
 * thread, the stickers must really be drawn and really move, the transparent overlay export must keep
 * them, and a Lottie player that cannot start must fall back to the plain emoji instead of failing.
 */
test.setTimeout(420_000)

interface Out {
  b64: string
  extension: string
  worker: boolean
}

async function openSample(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('./')
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('transcript')).toBeVisible({ timeout: 60_000 })
  return errors
}

async function runExport(page: Page, worker: boolean, extra: Record<string, unknown>, opts: Record<string, unknown> = {}, keep = 3): Promise<Out> {
  return page.evaluate(
    async ({ worker, extra, opts, keep }) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const load = (u: string): Promise<any> => import(/* @vite-ignore */ u)
      const [store, media, exp] = await Promise.all([load('/src/state/store.ts'), load('/src/state/media.ts'), load('/src/export/index.ts')])
      const p = store.getProject()
      const dur: number = p.media.duration
      const project = { ...p, ...extra, autoCuts: keep < dur ? [{ start: keep, end: dur }] : [] }
      const o = { ...exp.DEFAULT_EXPORT, resolution: 720, fps: 30, quality: 0.9, worker, ...opts }
      const r = await exp.exportVideo(project, media.getMedia().blob, o, () => undefined)
      const bytes = new Uint8Array(await r.blob.arrayBuffer())
      let bin = ''
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
      return { b64: btoa(bin), extension: r.extension, worker: r.worker }
    },
    { worker, extra, opts, keep },
  )
}

function save(out: Out, name: string): string {
  const path = test.info().outputPath(`${name}.${out.extension}`)
  writeFileSync(path, Buffer.from(out.b64, 'base64'))
  return path
}

function size(path: string): [number, number] {
  const s = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', path]).toString().trim()
  const [w, h] = s.split(',').map(Number)
  return [w, h]
}

function grabGray(path: string, t: number): Buffer {
  return execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', path, '-frames:v', '1', '-vf', 'format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 64 * 1024 * 1024 })
}

/** Grey pixels of a region (fractions of the frame). */
function region(path: string, t: number, [x0, y0, x1, y1]: [number, number, number, number]): number[] {
  const [w, h] = size(path)
  const buf = grabGray(path, t)
  const out: number[] = []
  for (let y = Math.round(y0 * h); y < Math.round(y1 * h); y++) for (let x = Math.round(x0 * w); x < Math.round(x1 * w); x++) out.push(buf[y * w + x])
  return out
}

const meanDiff = (a: number[] | Buffer, b: number[] | Buffer) => {
  let d = 0
  for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i])
  return d / a.length
}

/** Mean absolute grey difference between two files at a few timestamps (mid-animation included). */
function drift(a: string, b: string, times = [0.35, 0.8, 1.25, 1.7, 2.5]): number[] {
  return times.map((t) => {
    const x = grabGray(a, t)
    const y = grabGray(b, t)
    expect(x.length).toBe(y.length)
    return meanDiff(x, y)
  })
}

/** Share of pixels that differ clearly from another render. */
function coverage(a: string, plain: string, t: number): number {
  const x = grabGray(a, t)
  const y = grabGray(plain, t)
  let n = 0
  for (let i = 0; i < x.length; i++) if (Math.abs(x[i] - y[i]) > 40) n++
  return n / x.length
}

const LOTTIE = readFileSync(join(process.cwd(), 'e2e/fixtures/spin-box.lottie.json'), 'utf8')
const lottieInfo = { fr: 30, ip: 0, op: 30, w: 200, h: 200 }

// Big animated stickers (bundled Noto fire + rocket, and an imported spinning box) on still frames
// with no caption words, so the sticker regions only change when the animations do.
const STICKERS = {
  stickers: [
    { id: 's1', content: '🔥', lottie: 'noto:1f525', x: 0.28, y: 0.32, size: 0.3, start: 0, end: null, animation: 'pop' },
    { id: 's2', content: '🚀', lottie: 'noto:1f680', x: 0.72, y: 0.32, size: 0.26, start: 0.2, end: null, animation: 'pop', flip: true, rotate: 15 },
    { id: 's3', content: '🎞️', lottie: 'lottie:box1', x: 0.5, y: 0.72, size: 0.22, start: 0, end: null, animation: 'pop', speed: 1.5 },
  ],
  lottie: [{ id: 'box1', name: 'spin box', json: LOTTIE, ...lottieInfo }],
  progress: { enabled: false, position: 'bottom', color: '#FACC15', track: 'rgba(255,255,255,0.25)', thickness: 0.01 },
  title: { enabled: false, text: '', look: 'pill', y: 0.16, color: '#111111', background: '#FACC15', duration: 0 },
  autoEmoji: 'style',
  animatedEmoji: false,
}
const FIRE_REGION: [number, number, number, number] = [0.14, 0.12, 0.42, 0.52]
const BOX_REGION: [number, number, number, number] = [0.38, 0.6, 0.62, 0.84]
const ROCKET_REGION: [number, number, number, number] = [0.58, 0.12, 0.86, 0.52]

/** Mean change between two times of the pixels a sticker covers (differs from the plain clip) at both. */
function stickerChange(a: string, plain: string, t1: number, t2: number, r: [number, number, number, number]): number {
  const [a1, a2, p1, p2] = [region(a, t1, r), region(a, t2, r), region(plain, t1, r), region(plain, t2, r)]
  let d = 0
  let n = 0
  for (let i = 0; i < a1.length; i++) {
    if (Math.abs(a1[i] - p1[i]) > 24 && Math.abs(a2[i] - p2[i]) > 24) {
      d += Math.abs(a1[i] - a2[i])
      n++
    }
  }
  return n ? d / n : 0
}

/** Share of the pixels a sticker covers at either time that it covers at only one of them. */
function maskChange(a: string, plain: string, t1: number, t2: number, r: [number, number, number, number]): number {
  const [a1, a2, p1, p2] = [region(a, t1, r), region(a, t2, r), region(plain, t1, r), region(plain, t2, r)]
  let either = 0
  let one = 0
  for (let i = 0; i < a1.length; i++) {
    const c1 = Math.abs(a1[i] - p1[i]) > 24
    const c2 = Math.abs(a2[i] - p2[i]) > 24
    if (c1 || c2) either++
    if (c1 !== c2) one++
  }
  return either ? one / either : 0
}

/** Share of a region's pixels that differ clearly from the same region of another render. */
function regionCoverage(a: string, plain: string, t: number, r: [number, number, number, number]): number {
  const x = region(a, t, r)
  const y = region(plain, t, r)
  let n = 0
  for (let i = 0; i < x.length; i++) if (Math.abs(x[i] - y[i]) > 24) n++
  return n / x.length
}

test('animated stickers + imported Lottie: worker matches main thread, draw, and animate', async ({ page }) => {
  const errors = await openSample(page)
  const w = await runExport(page, true, { overlays: STICKERS, words: [] })
  const m = await runExport(page, false, { overlays: STICKERS, words: [] })
  expect(w.worker).toBe(true)
  expect(m.worker).toBe(false)
  const pw = save(w, 'stickers-worker')
  const pm = save(m, 'stickers-main')
  for (const d of drift(pw, pm)) expect(d).toBeLessThan(1.5)

  // The stickers really drew: compare with the same clip without overlays.
  const plain = save(await runExport(page, true, { words: [] }), 'plain')
  // Each sticker must change its own region (a whole-frame share depends on the clip's colours).
  expect(coverage(pw, plain, 1.2)).toBeGreaterThan(0.01)
  for (const r of [FIRE_REGION, ROCKET_REGION, BOX_REGION]) expect(regionCoverage(pw, plain, 1.2, r), `region ${r.join(',')}`).toBeGreaterThan(0.04)

  // The animations move. The sample clip moves too, so only look at pixels the sticker covers at both
  // times: a still sticker keeps them (codec noise aside), an animated one changes them. The same
  // stickers without their animation are the reference.
  const still = { ...STICKERS, stickers: STICKERS.stickers.map((s) => ({ ...s, lottie: undefined })), lottie: [] }
  const ps = save(await runExport(page, true, { overlays: still, words: [] }), 'stickers-still')
  // A flame changes colour where it stays; a spinning one-colour box changes shape instead.
  for (const r of [FIRE_REGION, BOX_REGION]) {
    const moved = stickerChange(pw, plain, 0.9, 1.4, r)
    const held = stickerChange(ps, plain, 0.9, 1.4, r)
    const reshaped = maskChange(pw, plain, 0.9, 1.4, r)
    const kept = maskChange(ps, plain, 0.9, 1.4, r)
    const msg = `region ${r.join(',')}: colour ${moved.toFixed(2)} vs still ${held.toFixed(2)}, shape ${reshaped.toFixed(3)} vs still ${kept.toFixed(3)}`
    expect(moved > held + 2 || reshaped > kept + 0.05, msg).toBe(true)
  }
  expect(errors).toEqual([])
})

test('animated keyword emoji: worker matches main thread and differ from static emoji', async ({ page }) => {
  const errors = await openSample(page)
  // beast style shows keyword emoji; force them on so any style works.
  const on = { ...STICKERS, stickers: [], lottie: [], autoEmoji: 'on', animatedEmoji: true }
  const off = { ...on, animatedEmoji: false }
  const w = save(await runExport(page, true, { overlays: on }), 'kw-worker')
  const m = save(await runExport(page, false, { overlays: on }), 'kw-main')
  for (const d of drift(w, m)) expect(d).toBeLessThan(1.5)
  // The project's words must include at least one keyword with a bundled animation for this to mean anything.
  const hasKeyword = await page.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const load = (u: string): Promise<any> => import(/* @vite-ignore */ u)
    const [store, src, exp] = await Promise.all([load('/src/state/store.ts'), load('/src/stickers/sources.ts'), load('/src/export/index.ts')])
    const p = store.getProject()
    const e = exp.deriveEdit({ ...p, overlays: { autoEmoji: 'on' } })
    return src.emojiKeys(e.pages, p.meta ?? {}, true).size
  })
  test.skip(hasKeyword === 0, 'sample transcript has no keyword with a bundled animation')
  const s = save(await runExport(page, true, { overlays: off }), 'kw-static')
  const diffs = [0.5, 1, 1.5, 2, 2.5].map((t) => coverage(w, s, t))
  expect(Math.max(...diffs)).toBeGreaterThan(0.0005)
  expect(errors).toEqual([])
})

test('transparent overlay export keeps animated stickers on an alpha background', async ({ page }) => {
  const errors = await openSample(page)
  const out = await runExport(page, true, { overlays: STICKERS }, { format: 'webm-overlay', captions: true })
  expect(out.extension).toBe('webm')
  const path = save(out, 'overlay')
  const [w, h] = size(path)
  // Decode with libvpx so the alpha plane is read, then count opaque / clear pixels.
  const rgba = execFileSync('ffmpeg', ['-v', 'error', '-c:v', 'libvpx-vp9', '-ss', '1.2', '-i', path, '-frames:v', '1', '-vf', 'format=rgba', '-f', 'rawvideo', '-'], { maxBuffer: 64 * 1024 * 1024 })
  expect(rgba.length).toBe(w * h * 4)
  let opaque = 0
  let clear = 0
  let fireOpaque = 0
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const a = rgba[(y * w + x) * 4 + 3]
      if (a > 200) opaque++
      if (a < 10) clear++
      if (a > 200 && x > FIRE_REGION[0] * w && x < FIRE_REGION[2] * w && y > FIRE_REGION[1] * h && y < FIRE_REGION[3] * h) fireOpaque++
    }
  expect(clear / (w * h)).toBeGreaterThan(0.5)
  expect(opaque / (w * h)).toBeGreaterThan(0.01)
  expect(fireOpaque).toBeGreaterThan(500)
  expect(errors).toEqual([])
})

test('a Lottie player that cannot start falls back to the plain emoji (export still succeeds)', async ({ page }) => {
  const errors = await openSample(page)
  const warnings: string[] = []
  page.on('console', (m) => {
    if (m.type() === 'warning') warnings.push(m.text())
  })
  // Block the player's WebAssembly for both the page and the worker.
  await page.context().route(/dotlottie-player.*\.wasm/, (r) => r.abort())
  const only = { ...STICKERS, stickers: [STICKERS.stickers[0]], lottie: [] }
  const w = await runExport(page, false, { overlays: only, words: [] })
  const path = save(w, 'fallback')
  const plain = save(await runExport(page, false, { words: [] }), 'fallback-plain')
  // The 🔥 glyph is drawn instead of the animation.
  expect(meanDiff(region(path, 1.2, FIRE_REGION), region(plain, 1.2, FIRE_REGION))).toBeGreaterThan(5)
  expect(warnings.some((t) => /plain emoji/.test(t))).toBe(true)
  expect(errors).toEqual([])
})
