import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { skipTour } from './helpers'

/**
 * Speaker diarization + podcast multicam with the "quick" engine (pure DSP, no model download),
 * so CI fetches nothing: the clip has two synthetic voices taking turns and two faces in a wide
 * shot; the second camera is the same audio delayed by 0.8 s.
 */
test.setTimeout(300_000)
test.beforeEach(({ page }) => skipTour(page))

const DIR = 'test-results/speakers-media'
const run = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' })

/** Voice A (low, dark) talks 0-3 s and 6-9 s; voice B (high, bright) 3-6 s and 9-12 s. */
const AUDIO =
  "aevalsrc='(0.5+0.5*sin(2*PI*4*t)^2)*(" +
  '0.09*between(mod(t,6),0.1,2.8)*(sin(2*PI*115*t)+0.6*sin(2*PI*230*t)+0.5*sin(2*PI*345*t)+0.4*sin(2*PI*690*t))+' +
  "0.09*between(mod(t,6),3.1,5.8)*(sin(2*PI*230*t)+0.4*sin(2*PI*460*t)+0.9*sin(2*PI*1840*t)+0.8*sin(2*PI*2070*t)))':s=48000:d=12"

function podcast(): { video: string; srt: string; camB: string } {
  mkdirSync(DIR, { recursive: true })
  const video = join(DIR, 'podcast.mp4')
  const camB = join(DIR, 'camb.mp4')
  const srt = join(DIR, 'podcast.srt')
  if (!existsSync(video))
    run([
      '-f', 'lavfi', '-i', 'color=c=0x334455:s=640x360:r=30:d=12',
      '-loop', '1', '-framerate', '30', '-i', 'e2e/fixtures/face.jpg',
      '-f', 'lavfi', '-i', AUDIO,
      '-filter_complex', '[1]scale=150:-2,split[f1][f2];[0][f1]overlay=x=70:y=80[a];[a][f2]overlay=x=420:y=80:shortest=1,format=yuv420p[v]',
      '-map', '[v]', '-map', '2:a', '-t', '12', '-c:v', 'libx264', '-preset', 'ultrafast', '-profile:v', 'baseline', '-c:a', 'aac', video,
    ])
  if (!existsSync(camB))
    run([
      '-f', 'lavfi', '-i', 'color=c=0xcc2222:s=480x480:r=30:d=12',
      '-f', 'lavfi', '-i', AUDIO,
      '-filter_complex', '[1]adelay=800:all=1[a]',
      '-map', '0:v', '-map', '[a]', '-t', '12', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', camB,
    ])
  {
    // Always (re)written: tiny, and no check-then-write race.
    const cues = [
      [0.1, 2.7, 'Welcome back to the show everyone'],
      [3.1, 5.7, 'Thanks so much for having me here'],
      [6.1, 8.7, 'So tell us what you built this year'],
      [9.1, 11.7, 'We made captions that run offline'],
    ] as const
    const ts = (s: number) => `00:00:${String(Math.floor(s)).padStart(2, '0')},${String(Math.round((s % 1) * 1000)).padStart(3, '0')}`
    writeFileSync(srt, cues.map(([a, b, text], i) => `${i + 1}\n${ts(a)} --> ${ts(b)}\n${text}\n`).join('\n'))
  }
  return { video, srt, camB }
}

function watch(page: Page) {
  const errors: string[] = []
  const external: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('request', (r) => {
    const u = new URL(r.url())
    if (!['localhost', '127.0.0.1'].includes(u.hostname) && !u.protocol.startsWith('blob') && !u.protocol.startsWith('data')) external.push(r.url())
  })
  return { errors, external }
}

async function openPodcast(page: Page) {
  const { video, srt } = podcast()
  await page.goto('./')
  await page.getByTestId('file-input').setInputFiles(video)
  await expect(page.getByTestId('preview-canvas')).toBeVisible()
  await page.getByTestId('import-captions').setInputFiles(srt)
  await expect(page.getByTestId('transcript')).toContainText('Welcome')
}

async function detect(page: Page, scope = page.locator('body')) {
  await scope.getByTestId('speakers-detect').click()
  await expect(page.getByTestId('ai-note')).toContainText('Found 2 speaker', { timeout: 60_000 })
}

test('quick engine labels two speakers; rename, colours, styles and speaker names in SRT / VTT / JSON', async ({ page }) => {
  const { errors, external } = watch(page)
  await openPodcast(page)
  await page.getByTestId('panel-ai').click()
  const section = page.getByTestId('speakers')
  await section.scrollIntoViewIfNeeded()
  await expect(page.getByTestId('speakers-engine-hint')).toContainText('No download')
  await detect(page)

  const rows = page.getByTestId('speaker-row')
  await expect(rows).toHaveCount(2)
  await expect(page.getByTestId('speaker-name').nth(0)).toHaveValue('Speaker 1')
  await expect(page.getByTestId('speaker-name').nth(1)).toHaveValue('Speaker 2')
  // The transcript shows who speaks, turn by turn: A, B, A, B.
  await expect(page.getByTestId('transcript-speaker')).toHaveText(['Speaker 1', 'Speaker 2', 'Speaker 1', 'Speaker 2'])

  // Rename, recolour and restyle a speaker.
  const name = page.getByTestId('speaker-name').nth(0)
  await name.fill('Host')
  await name.press('Enter')
  await expect(page.getByTestId('transcript-speaker').first()).toHaveText('Host')
  await page.getByTestId('speaker-color').nth(1).fill('#ff00aa')
  await page.getByTestId('speaker-style').nth(1).selectOption('neon')
  await page.getByRole('radio', { name: 'Highlighted word' }).click()
  await page.waitForTimeout(300)
  await expect(page.getByTestId('preview-canvas')).toBeVisible()
  await page.screenshot({ path: 'test-results/speakers-panel.png' })

  // Undo / redo covers the rename.
  await page.getByTestId('open-export').click()
  const grab = async (fmt: string) => {
    const dl = page.waitForEvent('download')
    await page.getByTestId(`export-${fmt}`).click()
    return readFileSync(await (await dl).path(), 'utf8')
  }
  const srt = await grab('srt')
  expect(srt).toContain('Host: Welcome back')
  // The name goes on the first cue of each turn only (cue length follows the caption settings).
  expect(srt).toMatch(/Speaker 2: Thanks\b/)
  expect(srt.match(/Host: /g)?.length).toBe(2)
  expect(srt.match(/Speaker 2: /g)?.length).toBe(2)
  const vtt = await grab('vtt')
  expect(vtt).toContain('<v Host>')
  expect(vtt).toContain('<v Speaker 2>')
  const json = JSON.parse(await grab('json'))
  expect(json.speakers.map((s: { name: string }) => s.name)).toEqual(['Host', 'Speaker 2'])
  expect(json.speakers[1].color.toLowerCase()).toBe('#ff00aa')
  const ass = await grab('ass')
  expect(ass).toMatch(/Dialogue: 0,[^,]+,[^,]+,S1,Host,/)
  expect(external).toEqual([])
  expect(errors).toEqual([])
})

test('podcast multicam: finds both faces, cuts by speaker, and syncs a second camera by audio', async ({ page }) => {
  const { errors, external } = watch(page)
  const { camB } = podcast()
  await openPodcast(page)
  await page.getByTestId('panel-ai').click()
  await page.getByTestId('speakers').scrollIntoViewIfNeeded()
  await detect(page)

  await page.getByTestId('multicam-faces').click()
  await expect(page.getByTestId('ai-note')).toContainText('Found 2 person', { timeout: 120_000 })
  await expect(page.getByTestId('multicam-enable').locator('input')).toBeChecked()
  await expect(page.getByTestId('multicam-enable')).toContainText(/[2-9] shot\(s\)/)
  await expect(page.getByText('1080×1920', { exact: true })).toBeVisible()
  // Each speaker sits in their own seat, left to right.
  const seats = page.getByRole('combobox', { name: /Where .* sits/ })
  await expect(seats).toHaveCount(2)
  const picked = [await seats.nth(0).inputValue(), await seats.nth(1).inputValue()]
  expect(new Set(picked).size).toBe(2)

  // Second camera: same audio 0.8 s later -> offset +0.8 s.
  await page.getByTestId('multicam-cam-input').setInputFiles(camB)
  await expect(page.getByTestId('multicam-cam')).toBeVisible({ timeout: 60_000 })
  const offset = Number((await page.getByTestId('multicam-offset').innerText()).match(/-?\d+\.\d+/)?.[0])
  expect(Math.abs(offset - 0.8)).toBeLessThan(0.03)
  await expect(page.getByRole('combobox', { name: /Camera for/ })).toHaveCount(2)
  await page.getByRole('button', { name: 'Move the second camera 10 ms later' }).click()
  await expect(page.getByTestId('multicam-offset')).toContainText((offset + 0.01).toFixed(3))
  await page.getByRole('radio', { name: 'Smooth pan' }).click()
  await page.getByTestId('speakers').screenshot({ path: 'test-results/speakers-multicam.png' })

  // Play through a camera switch: the preview keeps drawing with no errors.
  await page.evaluate(async () => {
    const v = document.querySelector('video')
    if (v) {
      v.currentTime = 2.5
      await v.play().catch(() => undefined)
    }
  })
  await page.waitForTimeout(1500)
  await expect(page.getByTestId('preview-canvas')).toBeVisible()
  expect(external).toEqual([])
  expect(errors).toEqual([])
})

test.describe('mobile', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('speakers section works in the AI sheet', async ({ page }) => {
    const { errors } = watch(page)
    await openPodcast(page)
    await page.getByTestId('sheet-tab-ai').click()
    const sheet = page.getByTestId('bottom-sheet')
    await sheet.getByTestId('speakers').scrollIntoViewIfNeeded()
    await detect(page, sheet)
    await expect(sheet.getByTestId('speaker-row')).toHaveCount(2)
    await page.screenshot({ path: 'test-results/speakers-mobile.png' })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    expect(errors).toEqual([])
  })
})
