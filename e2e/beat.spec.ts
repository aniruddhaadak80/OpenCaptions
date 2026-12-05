import { expect, test, type Page } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { skipTour } from './helpers'

/** Beat sync: BPM detection (worker), beat markers, caption/zoom/B-roll sync controls, beat-sync style. */
test.setTimeout(240_000)
test.beforeEach(({ page }) => skipTour(page))

function watch(page: Page) {
  const errors: string[] = []
  const external: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('request', (r) => {
    const u = new URL(r.url())
    if (!['localhost', '127.0.0.1'].includes(u.hostname) && !u.protocol.startsWith('blob') && !u.protocol.startsWith('data')) external.push(r.url())
  })
  return { errors, external }
}

async function openSample(page: Page) {
  await page.goto('./')
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('transcript')).toBeVisible({ timeout: 60_000 })
}

/** A 12 s 16-bit mono WAV click track at `bpm` (accented low click on each bar). */
function clickTrack(bpm: number): string {
  const sr = 22050
  const n = sr * 12
  const b = Buffer.alloc(44 + n * 2)
  b.write('RIFF', 0)
  b.writeUInt32LE(36 + n * 2, 4)
  b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20)
  b.writeUInt16LE(1, 22)
  b.writeUInt32LE(sr, 24)
  b.writeUInt32LE(sr * 2, 28)
  b.writeUInt16LE(2, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36)
  b.writeUInt32LE(n * 2, 40)
  const x = new Float32Array(n)
  const p = 60 / bpm
  for (let k = 0; 0.05 + k * p < 12; k++) {
    const s = Math.round((0.05 + k * p) * sr)
    const f = k % 4 === 0 ? 80 : 1500
    for (let i = 0; i < sr * 0.03 && s + i < n; i++) x[s + i] += (k % 4 === 0 ? 0.9 : 0.5) * Math.exp(-i / (sr * 0.006)) * Math.sin((2 * Math.PI * f * i) / sr)
  }
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i])) * 30000), 44 + i * 2)
  const path = join(mkdtempSync(join(tmpdir(), 'oc-beat-')), `clicks ${bpm}.wav`)
  writeFileSync(path, b)
  return path
}

const beatToggle = (page: Page) => page.getByTestId('beat-sync').getByRole('switch', { name: 'Sync edits to the beat' })

test('beat sync: built-in beds, uploaded track BPM in a worker, tempo override, markers and the beat-sync style', async ({ page }) => {
  const { errors, external } = watch(page)
  await openSample(page)
  await page.getByTestId('panel-audio').click()
  await expect(page.getByTestId('beat-sync')).toBeVisible()

  // Without music there is nothing to sync to.
  await beatToggle(page).check({ force: true })
  await expect(page.getByTestId('beat-status')).toHaveAttribute('data-state', 'none')
  await expect(page.getByTestId('timeline-beats')).toHaveCount(0)
  await page.getByTestId('beat-add-music').click()

  // The lo-fi bed has a known grid: ready at once with markers on the timeline.
  await expect(page.getByTestId('beat-status')).toHaveAttribute('data-state', 'ready')
  await expect(page.getByTestId('beat-status')).toHaveAttribute('data-bpm', '80')
  const markers = page.getByTestId('timeline-beats')
  await expect(markers).toHaveCount(1)
  const lofiCount = Number(await markers.getAttribute('data-count'))
  expect(lofiCount).toBeGreaterThan(3)

  await page.getByTestId('audio-bed-upbeat').click()
  await expect(page.getByTestId('beat-status')).toHaveAttribute('data-bpm', '120')
  expect(Number(await markers.getAttribute('data-count'))).toBeGreaterThan(lofiCount)

  // Tempo override doubles the grid; bars stay one per 4 detected beats.
  const bars = Number(await markers.getAttribute('data-bars'))
  await page.getByTestId('beat-sync').getByRole('radio', { name: '2×' }).click()
  await expect(page.getByTestId('beat-status')).toHaveAttribute('data-bpm', '240')
  expect(Number(await markers.getAttribute('data-bars'))).toBe(bars)
  await page.getByTestId('beat-sync').getByRole('radio', { name: '1×' }).click()

  // Controls: grid, strength, nudge and the three targets are labelled and keyboard reachable.
  await page.getByTestId('beat-sync').getByRole('radio', { name: 'Every bar' }).click()
  await expect(page.getByTestId('beat-sync').getByRole('radio', { name: 'Every bar' })).toHaveAttribute('aria-checked', 'true')
  const nudge = page.getByRole('slider', { name: 'Nudge beats' })
  await nudge.focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByTestId('beat-sync')).toContainText('+5 ms')
  for (const name of ['Caption pops on the beat', 'Zoom punches on the beat', 'B-roll cuts on the beat']) await expect(page.getByRole('switch', { name })).toBeChecked()

  // Upload a 128 BPM click track: analysed on-device in the beat worker.
  await page.getByTestId('audio-music-file').setInputFiles(clickTrack(128))
  await expect(page.getByTestId('beat-status')).toHaveAttribute('data-state', 'ready', { timeout: 60_000 })
  const bpm = Number(await page.getByTestId('beat-status').getAttribute('data-bpm'))
  expect(Math.abs(bpm - 128)).toBeLessThan(0.6)
  await expect(page.getByTestId('beat-status')).toContainText('BPM')

  // One click applies the beat-sync caption preset.
  await page.getByTestId('beat-style').click()
  await expect(page.getByTestId('beat-style')).toHaveCount(0)

  await page.getByTestId('beat-sync').screenshot({ path: test.info().outputPath('beat-panel.png') })
  await page.screenshot({ path: test.info().outputPath('beat-editor.png') })
  expect(errors).toEqual([])
  expect(external).toEqual([])
})

test('beat sync in Bengali and Hindi', async ({ page }) => {
  const { errors } = watch(page)
  for (const [lang, title, ready] of [
    ['bn', 'বিট সিঙ্ক', 'টাইমলাইনে বিট মার্কার'],
    ['hi', 'बीट सिंक', 'टाइमलाइन पर बीट मार्कर'],
  ] as const) {
    await page.goto('./')
    await page.evaluate((l) => localStorage.setItem('oc:locale', l), lang)
    await page.reload()
    await page.getByTestId('open-sample').click()
    await expect(page.getByTestId('transcript')).toBeVisible({ timeout: 60_000 })
    await page.getByTestId('panel-audio').click()
    const section = page.getByTestId('beat-sync')
    await expect(section).toContainText(title)
    await section.getByRole('switch').first().check({ force: true })
    await expect(page.getByTestId('beat-status')).toHaveAttribute('data-state', 'none')
    await page.getByTestId('beat-add-music').click()
    await expect(page.getByTestId('beat-status')).toHaveAttribute('data-state', 'ready')
    await expect(page.getByTestId('beat-status')).toContainText(ready)
    await section.screenshot({ path: test.info().outputPath(`beat-panel-${lang}.png`) })
  }
  await page.evaluate(() => localStorage.setItem('oc:locale', 'en'))
  expect(errors).toEqual([])
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test('beat sync works in the bottom sheet', async ({ page }) => {
    const { errors } = watch(page)
    await openSample(page)
    await page.getByTestId('sheet-tab-audio').click()
    const sheet = page.getByTestId('bottom-sheet')
    await expect(sheet.getByTestId('beat-sync')).toBeVisible()
    await sheet.getByTestId('beat-sync').getByRole('switch', { name: 'Sync edits to the beat' }).check({ force: true })
    await sheet.getByTestId('beat-add-music').click()
    await expect(sheet.getByTestId('beat-status')).toHaveAttribute('data-state', 'ready')
    await sheet.getByTestId('beat-sync').scrollIntoViewIfNeeded()
    await page.screenshot({ path: test.info().outputPath('beat-mobile.png') })
    expect(errors).toEqual([])
  })
})
