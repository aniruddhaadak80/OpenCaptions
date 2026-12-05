import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

/**
 * Speaker-coloured captions and multicam through the real export pipeline (dev server): the
 * OffscreenCanvas worker must render the same frames as the main thread, cut to the second camera
 * during the second speaker's shot, and colour that speaker's captions.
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

/** Label the sample's words: speaker A before 1.5 s, B after; returns the first B word's start. */
async function labelSpeakers(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const url = '/src/state/store.ts'
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const store: any = await import(/* @vite-ignore */ url)
    let firstB = Infinity
    store.updateProject((p: { words: { start: number }[] }) => ({
      ...p,
      words: p.words.map((w) => {
        const speaker = w.start < 1.5 ? 'A' : 'B'
        if (speaker === 'B') firstB = Math.min(firstB, w.start)
        return { ...w, speaker }
      }),
    }))
    return firstB
  })
}

async function runExport(page: Page, worker: boolean, extra: Record<string, unknown>, keep = 3): Promise<Out> {
  return page.evaluate(
    async ({ worker, extra, keep }) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const load = (u: string): Promise<any> => import(/* @vite-ignore */ u)
      const [store, media, exp] = await Promise.all([load('/src/state/store.ts'), load('/src/state/media.ts'), load('/src/export/index.ts')])
      const p = store.getProject()
      const dur: number = p.media.duration
      const project = { ...p, ...extra, autoCuts: keep < dur ? [{ start: keep, end: dur }] : [] }
      const o = { ...exp.DEFAULT_EXPORT, resolution: 720, fps: 30, quality: 0.9, worker }
      const r = await exp.exportVideo(project, media.getMedia().blob, o, () => undefined)
      const bytes = new Uint8Array(await r.blob.arrayBuffer())
      let bin = ''
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
      return { b64: btoa(bin), extension: r.extension, worker: r.worker }
    },
    { worker, extra, keep },
  )
}

function save(out: Out, name: string): string {
  const path = test.info().outputPath(`${name}.${out.extension}`)
  writeFileSync(path, Buffer.from(out.b64, 'base64'))
  return path
}

function grab(path: string, t: number, fmt: 'gray' | 'rgb24' = 'gray'): Buffer {
  return execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', path, '-frames:v', '1', '-vf', `format=${fmt}`, '-f', 'rawvideo', '-'], { maxBuffer: 64 * 1024 * 1024 })
}

function drift(a: string, b: string, t: number): number {
  const x = grab(a, t)
  const y = grab(b, t)
  expect(x.length).toBe(y.length)
  let d = 0
  for (let i = 0; i < x.length; i++) d += Math.abs(x[i] - y[i])
  return d / x.length
}

function changed(a: string, b: string, t: number): number {
  const x = grab(a, t)
  const y = grab(b, t)
  let n = 0
  for (let i = 0; i < x.length; i++) if (Math.abs(x[i] - y[i]) > 40) n++
  return n / x.length
}

/**
 * Share of pixels that are clearly green: the second camera is a solid green frame (the sample
 * video itself is red-orange, and speaker B's caption colour #00ff66 has too much blue to count).
 */
function greenShare(path: string, t: number): number {
  const px = grab(path, t, 'rgb24')
  let n = 0
  for (let i = 0; i < px.length; i += 3) if (px[i] < 90 && px[i + 1] > 150 && px[i + 2] < 90) n++
  return n / (px.length / 3)
}

test('multicam + speaker colours render identically in the worker and on the main thread', async ({ page }) => {
  const errors = await openSample(page)
  const firstB = await labelSpeakers(page)
  expect(firstB).toBeLessThan(2.4)
  const cam = test.info().outputPath('camb.mp4')
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x11dd11:s=320x320:r=30:d=6', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-g', '15', cam])
  await page.evaluate(async (b64) => {
    const url = '/src/broll/assets.ts'
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const assets: any = await import(/* @vite-ignore */ url)
    const bin = atob(b64)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    assets.setAssetBlob('camb-test', new Blob([bytes], { type: 'video/mp4' }))
  }, readFileSync(cam).toString('base64'))

  const multicam = {
    enabled: true,
    minShot: 0.8,
    transition: 'cut',
    zoom: 1.15,
    seats: [],
    camB: { assetId: 'camb-test', name: 'camb.mp4', width: 320, height: 320, duration: 6, offset: 0.2, confidence: 1 },
  }
  const speakers = { colorCaptions: true, colorTarget: 'text', profiles: { B: { color: '#00ff66', cam: 1 } }, multicam }
  const plain = save(await runExport(page, true, { speakers: { ...speakers, colorCaptions: false, multicam: { ...multicam, enabled: false } } }), 'plain')
  const w = await runExport(page, true, { speakers })
  const m = await runExport(page, false, { speakers })
  expect(w.worker).toBe(true)
  expect(m.worker).toBe(false)
  const pw = save(w, 'mc-worker')
  const pm = save(m, 'mc-main')
  for (const t of [0.5, 1.2, firstB + 0.3, 2.7]) expect(drift(pw, pm, t)).toBeLessThan(1.5)
  // Speaker A's shot is the main camera; speaker B's shot is the (green) second camera.
  expect(greenShare(pw, 0.5)).toBeLessThan(0.05)
  expect(greenShare(pw, Math.max(firstB + 0.3, 2.2))).toBeGreaterThan(0.5)
  // Speaker A's captions are recoloured (palette colour) compared with the plain export. Sampled
  // mid-word ("so", 0.84-1.2 s): the first caption only appears at 0.52 s, so a 0.5 s frame
  // has captions or not depending on the encoder's frame timestamps (H.264 MP4 vs VP9 WebM).
  expect(changed(pw, plain, 1.0)).toBeGreaterThan(0.0005)
  expect(errors).toEqual([])
})
