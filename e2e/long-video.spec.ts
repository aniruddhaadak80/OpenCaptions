import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { faceClip } from './ai-media'
import { skipTour } from './helpers'

/**
 * Long-video handling with the model-free demo engine (`?engine=demo`): an hour of synthetic
 * "speech" (a 0.5 s tone burst every second) is transcribed in overlapping chunks, with progress,
 * a time-left estimate, cancel and resume from IndexedDB, and no duplicated word at any seam.
 * Face analysis runs in a worker; export warns before 60 fps from a 4K source.
 */
test.setTimeout(600_000)

const DIR = 'test-results/long-media'
const ffmpeg = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' })

/** 60 min, 160x90 @ 1 fps, mono 16 kHz AAC: a word-like burst every second. ~8 MB. */
function hourClip(): string {
  const out = join(DIR, 'hour.mp4')
  if (existsSync(out)) return out
  mkdirSync(DIR, { recursive: true })
  ffmpeg([
    '-f', 'lavfi', '-i', 'color=c=0x334455:s=160x90:r=1:d=3600',
    '-f', 'lavfi', '-i', "aevalsrc='0.4*sin(2*PI*330*t)*lt(mod(t\\,1)\\,0.5)':s=16000:d=3600",
    '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'stillimage', '-pix_fmt', 'yuv420p', '-g', '600',
    '-c:a', 'aac', '-b:a', '16k', '-ac', '1', '-shortest', out,
  ])
  return out
}

/** 2 s of 3840x2160 at 30 fps (for the 4K / 60 fps export warning). */
function uhdClip(): string {
  const out = join(DIR, 'uhd.mp4')
  if (existsSync(out)) return out
  mkdirSync(DIR, { recursive: true })
  ffmpeg([
    '-f', 'lavfi', '-i', 'color=c=0x223344:s=3840x2160:r=30:d=2',
    '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:duration=2',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', out,
  ])
  return out
}

function watch(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  return errors
}

/** Words currently in the transcript, in order. */
const transcriptWords = (page: Page) =>
  page.locator('[data-testid="transcript"] [data-word]').evaluateAll((els) => els.map((e) => (e.textContent ?? '').trim()))

async function openHour(page: Page, query: string) {
  await skipTour(page)
  await page.goto(`./?engine=demo&${query}`)
  await page.getByTestId('file-input').setInputFiles(hourClip())
  await expect(page.getByTestId('preview-canvas')).toBeVisible({ timeout: 60_000 })
  await page.getByTestId('transcribe-cta').click()
  await expect(page.getByTestId('transcribe-long')).toBeVisible()
}

function expectNoSeamDuplicates(words: string[]) {
  // The demo engine names each word after its start time, so any copy left at a seam repeats a name.
  const seen = new Set<string>()
  const dupes = words.filter((w) => (seen.has(w) ? true : (seen.add(w), false)))
  expect(dupes).toEqual([])
}

test('an hour-long video transcribes in chunks with progress, time left and no duplicated words', async ({ page }) => {
  const errors = watch(page)
  await openHour(page, 'demoDelay=10')
  await page.getByTestId('transcribe-start').click()
  const chunks = page.getByTestId('transcribe-chunks')
  await expect(chunks).toContainText(/Part \d+ of 1[3-5]\d/, { timeout: 120_000 })
  await expect(page.getByTestId('transcribe-eta')).toContainText(/left/)
  await expect(page.getByTestId('transcript').locator('[data-word]').first()).toBeVisible({ timeout: 300_000 })
  const words = await transcriptWords(page)
  // One burst per second for an hour; a word may be lost at the very end of the file.
  expect(words.length).toBeGreaterThan(3500)
  expect(words.length).toBeLessThanOrEqual(3600)
  expectNoSeamDuplicates(words)
  expect(errors).toEqual([])
})

test('cancel keeps finished chunks; the next run resumes from IndexedDB', async ({ page }) => {
  const errors = watch(page)
  await openHour(page, 'demoDelay=60')
  await page.getByTestId('transcribe-start').click()
  const chunks = page.getByTestId('transcribe-chunks')
  await expect(chunks).toContainText(/Part (1\d|[2-9]\d) of/, { timeout: 120_000 })
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByTestId('transcribe-start')).toHaveCount(0)
  await expect(page.getByTestId('transcript').locator('[data-word]')).toHaveCount(0)

  // Resume in a fresh page load: the checkpoint survives a reload.
  await page.reload()
  await page.getByTestId('file-input').setInputFiles(hourClip())
  await expect(page.getByTestId('preview-canvas')).toBeVisible({ timeout: 60_000 })
  await page.getByTestId('transcribe-cta').click()
  await page.getByTestId('transcribe-start').click()
  await expect(page.getByTestId('transcribe-resumed')).toContainText(/\d+ parts were already done/, { timeout: 60_000 })
  const resumedAt = Number((await page.getByTestId('transcribe-resumed').innerText()).match(/(\d+)/)?.[1])
  expect(resumedAt).toBeGreaterThanOrEqual(10)
  await expect(page.getByTestId('transcript').locator('[data-word]').first()).toBeVisible({ timeout: 300_000 })
  const words = await transcriptWords(page)
  expect(words.length).toBeGreaterThan(3500)
  expectNoSeamDuplicates(words)
  expect(errors).toEqual([])
})

test('face analysis runs in a worker and still follows the face', async ({ page }) => {
  const errors = watch(page)
  const workers: string[] = []
  page.on('worker', (w) => workers.push(w.url()))
  await skipTour(page)
  await page.goto('./')
  await page.getByTestId('file-input').setInputFiles(faceClip())
  await expect(page.getByTestId('preview-canvas')).toBeVisible()
  await page.getByTestId('panel-ai').click()
  await page.getByTestId('ai-track').click()
  await expect(page.getByTestId('ai-note')).toContainText('following the face', { timeout: 120_000 })
  const pct = Number((await page.getByTestId('ai-note').innerText()).match(/(\d+)%/)?.[1])
  expect(pct).toBeGreaterThanOrEqual(60)
  expect(workers.some((u) => /face\.worker/.test(u))).toBe(true)
  expect(errors).toEqual([])
})

test('export warns before 60 fps from a 4K source and offers 30 fps', async ({ page }) => {
  const errors = watch(page)
  await skipTour(page)
  await page.goto('./')
  await page.getByTestId('file-input').setInputFiles(uhdClip())
  await expect(page.getByTestId('preview-canvas')).toBeVisible({ timeout: 60_000 })
  await page.getByTestId('open-export').click()
  await page.getByRole('radio', { name: '60', exact: true }).click()
  await page.getByTestId('export-start').click()
  const warning = page.getByTestId('export-warning')
  await expect(warning).toBeVisible()
  await expect(warning).toContainText('4K')
  await page.getByTestId('export-warn-30fps').click()
  await expect(warning).toHaveCount(0)
  await expect(page.getByRole('radio', { name: '30', exact: true })).toBeChecked()
  expect(errors).toEqual([])
})

test('a long video shows that its export streams to disk', async ({ page }) => {
  await skipTour(page)
  await page.goto('./')
  await page.getByTestId('file-input').setInputFiles(hourClip())
  await expect(page.getByTestId('preview-canvas')).toBeVisible({ timeout: 60_000 })
  await page.getByTestId('open-export').click()
  await expect(page.getByTestId('export-streamed')).toBeVisible()
})
