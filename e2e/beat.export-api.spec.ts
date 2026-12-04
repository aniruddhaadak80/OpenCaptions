import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'

/**
 * Beat sync through the real export pipeline (dev server): the plan carries the caption beats and
 * the beat punches, the OffscreenCanvas worker renders them identically to the main thread, and
 * the punches really change the frames on the beat.
 */
test.setTimeout(420_000)

interface Out {
  b64: string
  extension: string
  worker: boolean
}

const BEAT = (extra: Record<string, unknown> = {}) => ({
  styleId: 'beat-sync',
  audio: {
    denoise: { enabled: false, strength: 0.85 },
    loudness: { target: 'off', truePeak: -1 },
    music: { enabled: true, source: { kind: 'bed', id: 'upbeat' }, volumeDb: -18, duck: true, duckDb: 12, fadeIn: 1, fadeOut: 2 },
  },
  beat: {
    enabled: true,
    strength: 1,
    captions: true,
    zooms: true,
    broll: true,
    offsetMs: 0,
    division: 2,
    tempo: 1,
    grid: { bpm: 120, period: 0.5, phase: 0, downbeat: 0, duration: 8, confidence: 1, onsets: [], key: 'bed:upbeat' },
    ...extra,
  },
})

async function openSample(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('./')
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('transcript')).toBeVisible({ timeout: 60_000 })
  return errors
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

function grabGray(path: string, t: number): Buffer {
  return execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', path, '-frames:v', '1', '-vf', 'format=gray', '-f', 'rawvideo', '-'], {
    maxBuffer: 64 * 1024 * 1024,
  })
}

const diff = (a: string, b: string, t: number) => {
  const x = grabGray(a, t)
  const y = grabGray(b, t)
  expect(x.length).toBe(y.length)
  let d = 0
  for (let i = 0; i < x.length; i++) d += Math.abs(x[i] - y[i])
  return d / x.length
}

test('the export plan carries caption beats and beat punches', async ({ page }) => {
  const errors = await openSample(page)
  const plan = await page.evaluate(async (extra) => {
    const url = '/src/export/index.ts'
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const exp: any = await import(/* @vite-ignore */ url)
    const s = '/src/state/store.ts'
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const store: any = await import(/* @vite-ignore */ s)
    const p = { ...store.getProject(), ...extra }
    const r = exp.buildPlan(p, { ...exp.DEFAULT_EXPORT, resolution: 720 })
    const off = exp.buildPlan({ ...p, beat: { ...p.beat, enabled: false } }, { ...exp.DEFAULT_EXPORT, resolution: 720 })
    return {
      beats: r.beats?.times.length ?? 0,
      strength: r.beats?.strength,
      punches: (r.fx?.zooms ?? []).filter((z: { kind: string }) => z.kind === 'beat').length,
      offBeats: off.beats ? 1 : 0,
      offPunches: (off.fx?.zooms ?? []).filter((z: { kind: string }) => z.kind === 'beat').length,
    }
  }, BEAT())
  expect(plan.beats).toBeGreaterThan(3)
  expect(plan.strength).toBe(1)
  expect(plan.punches).toBeGreaterThan(1)
  expect(plan.offBeats).toBe(0)
  expect(plan.offPunches).toBe(0)
  expect(errors).toEqual([])
})

test('beat-synced export: worker and main thread match, and punches land on the beat', async ({ page }) => {
  const errors = await openSample(page)
  const w = await runExport(page, true, BEAT())
  const m = await runExport(page, false, BEAT())
  const off = await runExport(page, true, BEAT({ enabled: false }))
  expect(w.worker).toBe(true)
  expect(m.worker).toBe(false)
  const pw = save(w, 'beat-worker')
  const pm = save(m, 'beat-main')
  const po = save(off, 'beat-off')
  for (const t of [0.3, 1.05, 1.6, 2.05, 2.6]) expect(diff(pw, pm, t)).toBeLessThan(1.5)
  // 1.04 s is just after the beat at 1 s (every 2 beats at 120 BPM): the punch-in changes the frame.
  expect(diff(pw, po, 1.04)).toBeGreaterThan(2)
  expect(errors).toEqual([])
})
