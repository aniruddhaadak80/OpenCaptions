import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import AxeBuilder from '@axe-core/playwright'
import { skipTour } from './helpers'

test.setTimeout(180_000)
test.beforeEach(({ page }) => skipTour(page))

function trackErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  return errors
}

async function openWith(page: Page, srt: string) {
  await page.goto('./')
  await page.getByTestId('file-input').setInputFiles('e2e/fixtures/tiny.mp4')
  await expect(page.getByTestId('preview-canvas')).toBeVisible()
  await page.getByTestId('import-captions').setInputFiles(srt)
  await page.getByTestId('panel-style').click()
}

/**
 * Text outside markup tags (<b>, <c.word>, <00:00:01.000>). A single pass that drops everything
 * from a '<' to its '>' (an unclosed '<' drops the rest of the line), so nothing tag-like can be
 * reassembled from the leftovers, unlike a regex replace (CodeQL js/incomplete-multi-character-sanitization).
 */
function textOutsideTags(line: string): string {
  let out = ''
  let inTag = false
  for (const ch of line) {
    if (ch === '<') inTag = true
    else if (ch === '>' && inTag) inTag = false
    else if (!inTag) out += ch
  }
  return out
}

/** Caption text of an SRT / VTT file on one line (cue numbers, timings and headers dropped). */
function cueText(file: string): string {
  return file
    .split(/\r?\n/)
    .filter((l) => l.trim() && !/^\d+$/.test(l.trim()) && !l.includes('-->') && l.trim() !== 'WEBVTT')
    .map((l) => textOutsideTags(l).trim())
    .join(' ')
}

async function downloadSubs(page: Page, format: 'srt' | 'vtt' | 'ass' | 'json', name: string): Promise<string> {
  await page.getByTestId('open-export').click()
  const dl = page.waitForEvent('download')
  await page.getByTestId(`export-${format}`).click()
  const path = test.info().outputPath(name)
  await (await dl).saveAs(path)
  await page.keyboard.press('Escape')
  return readFileSync(path, 'utf8')
}

test('Banglish: Roman toggle changes captions and every subtitle export, native comes back', async ({ page }) => {
  const errors = trackErrors(page)
  await openWith(page, 'e2e/fixtures/bangla.srt')
  const section = page.getByTestId('roman-section')
  await expect(section).toBeVisible()
  // Mixed Bengali + English is flagged.
  await expect(page.getByTestId('roman-codeswitch')).toBeVisible()
  await expect(page.getByTestId('roman-sample-roman')).toContainText('ajke amra kolkata jacchi')

  // Native export first.
  expect(cueText(await downloadSubs(page, 'srt', 'native.srt'))).toContain('আজকে আমরা')

  await section.getByRole('radio', { name: /Roman/ }).click()
  await expect(section.getByRole('radio', { name: /Roman/ })).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByTestId('roman-codeswitch')).toHaveCount(0)

  const srt = await downloadSubs(page, 'srt', 'roman.srt')
  expect(cueText(srt)).toContain('ajke amra kolkata jacchi kemon acho? meeting ta cancel')
  expect(srt).toMatch(/00:00:00,1\d\d -->/)
  expect(srt).not.toMatch(/[\u0980-\u09ff]/)
  const vtt = await downloadSubs(page, 'vtt', 'roman.vtt')
  expect(vtt).toContain('kolkata')
  expect(vtt).not.toMatch(/[\u0980-\u09ff]/)
  const ass = await downloadSubs(page, 'ass', 'roman.ass')
  expect(ass.toLowerCase()).toContain('kolkata')
  expect(ass).not.toMatch(/[\u0980-\u09ff]/)
  const json = JSON.parse(await downloadSubs(page, 'json', 'roman.json')) as { transcript: { words: { text: string }[] } }
  expect(json.transcript.words.map((w) => w.text).slice(0, 4)).toEqual(['ajke', 'amra', 'kolkata', 'jacchi'])

  // The transcript itself keeps the original words.
  await expect(page.getByTestId('transcript')).toContainText('কলকাতা')

  // Undo brings the native script back.
  await page.keyboard.press('ControlOrMeta+z')
  await expect(section.getByRole('radio', { name: /Native/ })).toHaveAttribute('aria-checked', 'true')
  expect(errors).toEqual([])
})

test('Hinglish: personal spelling dictionary persists and applies to exports', async ({ page }) => {
  const errors = trackErrors(page)
  await openWith(page, 'e2e/fixtures/hindi.srt')
  const section = page.getByTestId('roman-section')
  await section.getByRole('radio', { name: /Roman/ }).click()
  await expect(page.getByTestId('roman-sample-roman')).toContainText('yaar ye bahut accha hai')

  await page.getByTestId('roman-dict').locator('summary').click()
  await page.getByTestId('roman-dict-from').fill('अच्छा')
  await page.getByTestId('roman-dict-to').fill('achha')
  await page.getByTestId('roman-dict-add').click()
  await expect(page.getByTestId('roman-dict-list')).toContainText('achha')
  await expect(page.getByTestId('roman-sample-roman')).toContainText('bahut achha hai')
  // Focus returns to the first field for the next entry.
  await expect(page.getByTestId('roman-dict-from')).toBeFocused()

  const srt = await downloadSubs(page, 'srt', 'hinglish.srt')
  expect(cueText(srt)).toBe('yaar ye video bahut achha hai kya scene hai bhai')

  // Survives a reload (stored on this device).
  expect(await page.evaluate(() => localStorage.getItem('oc:spelling-dict'))).toContain('achha')

  const a11y = await new AxeBuilder({ page }).include('[data-testid="roman-section"]').analyze()
  expect(a11y.violations.map((v) => v.id)).toEqual([])
  expect(errors).toEqual([])
})

test('Roman script on a phone + command palette toggle; Hinglish model option in the transcribe dialog', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const errors = trackErrors(page)
  await page.goto('./')
  await page.getByTestId('file-input').setInputFiles('e2e/fixtures/tiny.mp4')
  await expect(page.getByTestId('preview-canvas')).toBeVisible()
  await page.getByTestId('import-captions').setInputFiles('e2e/fixtures/hindi.srt')
  await page.keyboard.press('ControlOrMeta+k')
  await page.keyboard.type('hinglish')
  await page.keyboard.press('Enter')
  const section = page.getByTestId('roman-section')
  await expect(section).toBeVisible()
  await expect(section.getByRole('radio', { name: /Roman/ })).toHaveAttribute('aria-checked', 'true')
  const box = await section.boundingBox()
  expect(box!.width).toBeLessThanOrEqual(390)

  await page.keyboard.press('Escape')
  await page.keyboard.press('ControlOrMeta+k')
  await page.keyboard.type('whisper transcribe')
  await page.keyboard.press('Enter')
  const hinglish = page.getByTestId('transcribe-hinglish')
  await expect(hinglish).toBeVisible()
  await hinglish.getByRole('switch').check({ force: true })
  await expect(page.getByRole('dialog')).toContainText('135 MB')
  await page.keyboard.press('Escape')
  expect(errors).toEqual([])
})
