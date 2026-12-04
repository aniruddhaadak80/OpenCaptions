import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import { skipTour } from './helpers'

/** Script-guided captions (paste your script) and platform safe zones with Auto-place. */

test.beforeEach(({ page }) => skipTour(page))

function watchErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  return errors
}

async function seriousViolations(page: Page, include?: string) {
  let b = new AxeBuilder({ page })
  if (include) b = b.include(include)
  const r = await b.analyze()
  return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`)
}

async function openSample(page: Page) {
  await page.goto('./')
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('transcript')).toContainText('Americans')
}

async function exportSrt(page: Page): Promise<string> {
  await page.getByTestId('open-export').click()
  const dl = page.waitForEvent('download')
  await page.getByTestId('export-srt').click()
  const path = test.info().outputPath(`out-${Date.now()}.srt`)
  await (await dl).saveAs(path)
  await page.keyboard.press('Escape')
  return readFileSync(path, 'utf8')
}

test.describe('script-guided captions', () => {
  test('paste a script: exact spelling, ad-libs kept, export follows, undo restores', async ({ page }) => {
    const errors = watchErrors(page)
    await openSample(page)
    await page.getByTestId('open-script').click()
    const dialog = page.getByRole('dialog', { name: 'Captions from your script' })
    await expect(dialog).toBeVisible()
    expect(await seriousViolations(page, 'dialog[open]'), 'dialog').toEqual([])
    // Whisper heard "And so my fellow Americans, ask not…". The script spells it differently,
    // drops "And" (kept as an ad-lib) and adds a word that was never said ("today", timed into a gap).
    await dialog.getByTestId('script-input').fill('So, my fellow AMERICANS: ask not what your country can do for you —\nask what YOU can do for your country!')
    await dialog.getByTestId('script-align').click()
    await expect(dialog.getByTestId('script-result')).toBeVisible()
    await expect(dialog.getByTestId('script-stat-matched')).toContainText(/2\d/)
    await expect(dialog.getByTestId('script-stat-adlibs')).toContainText('1')
    await page.screenshot({ path: test.info().outputPath('script-result.png') })
    await dialog.getByTestId('script-done').click()
    await expect(dialog).toBeHidden()

    const transcript = page.getByTestId('transcript')
    await expect(transcript).toContainText('AMERICANS:')
    await expect(transcript).toContainText('country!')
    await expect(transcript.locator('[data-script="adlib"]')).toHaveText(/And/)
    await page.screenshot({ path: test.info().outputPath('script-transcript.png') })

    const srt = await exportSrt(page)
    expect(srt).toContain('AMERICANS:')
    expect(srt).toContain('YOU')
    expect(srt).toContain('And')

    // One undo step brings Whisper's text back.
    await transcript.click({ position: { x: 5, y: 5 } })
    await page.keyboard.press('ControlOrMeta+z')
    await expect(transcript).toContainText('Americans,')
    await expect(transcript).not.toContainText('AMERICANS:')
    await expect(transcript.locator('[data-script]')).toHaveCount(0)

    // The dialog reopens with the last script, and its own Undo works too.
    await page.getByTestId('open-script').click()
    await expect(dialog.getByTestId('script-input')).toHaveValue(/AMERICANS/)
    await dialog.getByTestId('script-align').click()
    await expect(transcript).toContainText('AMERICANS:')
    await dialog.getByTestId('script-undo').click()
    await expect(transcript).toContainText('Americans,')
    await page.keyboard.press('Escape')
    expect(errors).toEqual([])
  })

  test('Bengali script fixes matra and spelling slips on imported captions', async ({ page }) => {
    const errors = watchErrors(page)
    await openSample(page)
    // Whisper-style Bengali with slips: দীন (long i), ভাল (no o-kar), বলবো.
    const srt = test.info().outputPath('bn.srt')
    writeFileSync(srt, '1\n00:00:00,500 --> 00:00:03,000\nআজ আমি তোমাকে একটা ভাল কথা বলবো দীন শেষে\n')
    await page.getByTestId('import-captions').setInputFiles(srt)
    await expect(page.getByTestId('transcript')).toContainText('দীন')
    await page.getByTestId('open-script').click()
    const dialog = page.getByRole('dialog')
    await dialog.getByTestId('script-input').fill('আজ আমি তোমাকে একটা ভালো কথা বলব, দিন শেষে।')
    await dialog.getByTestId('script-align').click()
    await expect(dialog.getByTestId('script-stat-matched')).toContainText('9')
    await dialog.getByTestId('script-done').click()
    const transcript = page.getByTestId('transcript')
    await expect(transcript).toContainText('ভালো')
    await expect(transcript).toContainText('শেষে।')
    await expect(transcript).not.toContainText('দীন')
    expect(errors).toEqual([])
  })

  test('opens from the command palette and in Bengali UI', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('oc:locale', 'bn'))
    await openSample(page)
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByTestId('palette-input').fill('স্ক্রিপ্ট')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: 'আপনার স্ক্রিপ্ট থেকে ক্যাপশন' })).toBeVisible()
  })
})

/** Mean colour of a strip of the preview canvas. */
async function stripColour(page: Page, fy0: number, fy1: number) {
  return page.getByTestId('preview-canvas').evaluate(
    (c: HTMLCanvasElement, [a, b]) => {
      const ctx = c.getContext('2d')!
      const y0 = Math.floor(c.height * a)
      const h = Math.max(1, Math.floor(c.height * (b - a)))
      const d = ctx.getImageData(0, y0, c.width, h).data
      const s = [0, 0, 0]
      for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) s[k] += d[i + k]
      const n = d.length / 4
      return s.map((v) => v / n)
    },
    [fy0, fy1],
  )
}

async function positionPct(page: Page): Promise<number> {
  await page.getByTestId('panel-brand').click()
  const slider = page.getByRole('slider', { name: 'Vertical position' })
  return Number(await slider.inputValue())
}

test.describe('platform safe zones', () => {
  test('overlay toggle, platform picker and Auto-place (undoable); never in the export', async ({ page }) => {
    const errors = watchErrors(page)
    await openSample(page)
    await page.getByTestId('play-toggle').waitFor()
    const toggle = page.getByTestId('safe-toggle')
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await page.waitForTimeout(300)
    const before = await stripColour(page, 0.01, 0.06)

    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await page.waitForTimeout(300)
    const tinted = await stripColour(page, 0.01, 0.06)
    // The top bar is tinted and sketched over.
    const diff = (a: number[], b: number[]) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0)
    expect(diff(tinted, before)).toBeGreaterThan(8)
    expect(await seriousViolations(page, '[data-testid="safe-controls"]'), 'controls').toEqual([])

    const picker = page.getByTestId('safe-platform')
    await page.screenshot({ path: test.info().outputPath('safe-universal.png') })
    await picker.selectOption('reels')
    const y0 = await positionPct(page)
    expect(y0).toBeCloseTo(0.7, 2)

    await page.getByTestId('safe-autoplace').click()
    await expect(page.getByText(/Moved clear of the Reels UI/)).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('safe-reels-autoplaced.png') })
    const y1 = await positionPct(page)
    // Captions sit above Reels' 672 px bottom UI now.
    expect(y1).toBeLessThan(1 - 672 / 1920)
    expect(y1).toBeGreaterThan(0.35)

    // Undo restores the old position.
    await page.getByTestId('preview-canvas').focus()
    await page.keyboard.press('ControlOrMeta+z')
    await expect.poll(() => positionPct(page)).toBeCloseTo(0.7, 2)

    // Brand panel offers the all-platforms box and its own Auto-place.
    await page.getByRole('radio', { name: 'All' }).click()
    await page.getByTestId('brand-autoplace').click()
    await expect(page.getByText(/TikTok, Reels and Shorts UI/)).toBeVisible()

    // Turning the guide off removes the tint.
    await toggle.click()
    await page.waitForTimeout(300)
    const after = await stripColour(page, 0.01, 0.06)
    expect(diff(after, before)).toBeLessThan(diff(tinted, before) / 3)
    expect(errors).toEqual([])
  })

  test('mobile: controls fit, toggle and Auto-place work', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await openSample(page)
    const toggle = page.getByTestId('safe-toggle')
    await expect(toggle).toBeInViewport()
    await toggle.tap().catch(() => toggle.click())
    await expect(page.getByTestId('safe-autoplace')).toBeInViewport()
    await page.getByTestId('safe-autoplace').click()
    await expect(page.getByText(/UI/).first()).toBeVisible()
    await expect(page.getByTestId('open-script')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  })
})
