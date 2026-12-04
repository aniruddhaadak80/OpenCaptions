import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { startLiveRelay } from '../packages/cli/src/live'
import { skipTour } from './helpers'

/**
 * Live captions (/live/): Chromium's fake microphone plays a generated WAV (bursts of
 * speech-level noise with pauses), the page captures it through the AudioWorklet, resamples it
 * and runs the rolling window. The recogniser is the demo engine (?engine=demo), which "hears" a
 * fixed script wherever there is sound, so no model is downloaded. Overlays are followed over the
 * BroadcastChannel and, in a separate browser context like OBS, over the local relay.
 */

const SHOTS = 'test-results/live'
mkdirSync(SHOTS, { recursive: true })

/** 16-bit mono WAV: 2.2 s of noise at speech level, 0.8 s of silence, repeated. */
function speechLikeWav(path: string, seconds = 12, rate = 48000) {
  const n = seconds * rate
  const buf = Buffer.alloc(44 + n * 2)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + n * 2, 4)
  buf.write('WAVEfmt ', 8)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(rate, 24)
  buf.writeUInt32LE(rate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(n * 2, 40)
  let seed = 7
  for (let i = 0; i < n; i++) {
    const t = i / rate
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    const v = t % 3 < 2.2 ? (seed / 0x7fffffff - 0.5) * 0.5 : 0
    buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2)
  }
  writeFileSync(path, buf)
}

const WAV = join(process.cwd(), SHOTS, 'fake-mic.wav')
speechLikeWav(WAV)

test.use({
  permissions: ['microphone'],
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${WAV}`] },
})
test.setTimeout(120_000)
test.beforeEach(({ page }) => skipTour(page))

function watchErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`)
  })
  return errors
}

/** Share of bright pixels in the lower part of a canvas (captions drawn there). */
async function captionInk(page: Page, testId = 'live-canvas'): Promise<number> {
  return page.getByTestId(testId).first().evaluate((c: HTMLCanvasElement) => {
    const ctx = c.getContext('2d')!
    const d = ctx.getImageData(0, Math.round(c.height * 0.45), c.width, Math.round(c.height * 0.5)).data
    let bright = 0
    for (let i = 0; i < d.length; i += 16) if (d[i + 3] > 200 && d[i] + d[i + 1] + d[i + 2] > 600) bright++
    return bright / (d.length / 16)
  })
}

test('mic → rolling window → word-by-word captions, latency and transcript', async ({ page }) => {
  const errors = watchErrors(page)
  await page.goto('./live/?engine=demo')
  await expect(page.locator('h1')).toHaveText('Live captions for streams, calls and talks')
  await expect(page.getByTestId('live-engine')).toHaveValue('demo')
  await page.getByRole('radio', { name: 'Microphone' }).click()
  await page.getByTestId('live-style').selectOption('beast')
  await page.getByTestId('live-start').click()
  await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'listening')
  // The fake mic is heard: the level meter moves.
  await expect.poll(async () => Number(await page.getByTestId('live-level').getAttribute('aria-valuenow')), { timeout: 10_000 }).toBeGreaterThan(10)
  // The first words of the demo script are committed in order.
  await expect(page.getByTestId('live-transcript')).toContainText('This is a live caption', { timeout: 30_000 })
  await expect(page.getByTestId('live-latency')).toBeVisible()
  await expect(page.getByTestId('live-latency')).toHaveAttribute('data-level', /good|ok|slow/)
  await expect.poll(() => captionInk(page), { timeout: 10_000 }).toBeGreaterThan(0.002)
  await page.screenshot({ path: `${SHOTS}/live-studio.png`, fullPage: false })
  await page.getByTestId('live-canvas').screenshot({ path: `${SHOTS}/live-canvas.png` })

  await page.getByTestId('live-stop').click()
  await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'idle')
  const download = page.waitForEvent('download')
  await page.getByTestId('live-srt').click()
  const srt = await (await download).path()
  expect(srt).toBeTruthy()
  expect(errors).toEqual([])
})

test('the overlay follows the control tab over BroadcastChannel, on a transparent page', async ({ page, context }) => {
  const errors = watchErrors(page)
  const overlay = await context.newPage()
  const overlayErrors = watchErrors(overlay)
  await overlay.setViewportSize({ width: 960, height: 540 })
  await overlay.goto('./live/overlay/?show=original')
  await expect(overlay.getByTestId('live-overlay')).toBeAttached()
  // See-through for OBS: nothing paints the page background.
  expect(await overlay.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgba(0, 0, 0, 0)')
  expect(await overlay.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)).toBe('rgba(0, 0, 0, 0)')
  expect(await overlay.locator('meta[name="robots"]').getAttribute('content')).toContain('noindex')

  await page.goto('./live/?engine=demo')
  await page.getByRole('radio', { name: 'Demo signal' }).click()
  await page.getByTestId('live-style').selectOption('neon')
  await page.getByTestId('live-start').click()
  await expect(overlay.getByTestId('live-overlay-text')).toContainText('live', { timeout: 30_000 })
  await expect(overlay.getByTestId('live-overlay')).toHaveAttribute('data-style', 'neon')
  // Changing the style in the control tab restyles the overlay.
  await page.getByTestId('live-style').selectOption('beast')
  await expect(overlay.getByTestId('live-overlay')).toHaveAttribute('data-style', 'beast')
  await expect.poll(() => captionInk(overlay), { timeout: 10_000 }).toBeGreaterThan(0.001)
  await overlay.screenshot({ path: `${SHOTS}/live-overlay-transparent.png`, omitBackground: true })
  // A style fixed in the URL wins over the control tab.
  await overlay.goto('./live/overlay/?style=karaoke')
  await expect(overlay.getByTestId('live-overlay')).toHaveAttribute('data-style', 'karaoke')
  await page.getByTestId('live-stop').click()
  expect(errors).toEqual([])
  expect(overlayErrors).toEqual([])
})

test('OBS path: a separate browser context gets the captions through the local relay', async ({ page, browser, baseURL }) => {
  const relay = await startLiveRelay({ port: 0 })
  try {
    // Another context shares no BroadcastChannel with this one, just like OBS and Chrome.
    const obs = await browser.newContext({ baseURL, viewport: { width: 1280, height: 720 } })
    const overlay = await obs.newPage()
    const overlayErrors = watchErrors(overlay)
    await overlay.goto(`./live/overlay/?ws=${relay.port}&bg=green`)
    await expect.poll(() => relay.clientCount()).toBe(1)

    await page.goto(`./live/?engine=demo&ws=${relay.port}`)
    await expect(page.getByTestId('live-relay-status')).toHaveAttribute('data-status', 'connected')
    await expect(page.getByTestId('live-obs-url')).toHaveValue(new RegExp(`/live/overlay/\\?ws=${relay.port}`))
    await page.getByRole('radio', { name: 'Demo signal' }).click()
    await page.getByTestId('live-start').click()
    await expect(overlay.getByTestId('live-overlay-text')).toContainText('caption', { timeout: 30_000 })
    await overlay.screenshot({ path: `${SHOTS}/live-overlay-obs-green.png` })
    await page.getByTestId('live-stop').click()
    expect(overlayErrors).toEqual([])
    await obs.close()
  } finally {
    await relay.close()
  }
})

test('live page: accessible, translated, and works on a phone', async ({ page }) => {
  await page.goto('./live/')
  await expect(page.getByTestId('live-start')).toBeVisible()
  const r = await new AxeBuilder({ page }).analyze()
  const serious = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`)
  expect(serious).toEqual([])
  // Translation line: the hint names the on-device model download once a language is set.
  await page.getByTestId('live-language').selectOption('en')
  await page.getByTestId('live-translate').selectOption('hi')
  await expect(page.getByTestId('live-translate-hint')).toContainText('113 MB')
  // Interface in Bengali.
  await page.getByLabel('Language', { exact: true }).selectOption('bn')
  await expect(page.getByTestId('live-start')).toContainText('লাইভ ক্যাপশন শুরু করুন')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByTestId('live-start').scrollIntoViewIfNeeded()
  const box = await page.getByTestId('live-canvas').boundingBox()
  expect(box!.width).toBeLessThanOrEqual(390)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  expect(overflow).toBeLessThanOrEqual(1)
  await page.screenshot({ path: `${SHOTS}/live-mobile-bn.png`, fullPage: false })
})
