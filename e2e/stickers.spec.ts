import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { join } from 'node:path'
import { skipTour } from './helpers'

/** Stickers, animated emoji and Lottie import in the production build (issue #9). */
test.setTimeout(180_000)

test.beforeEach(({ page }) => skipTour(page))

function watch(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    // Inline-script CSP violations on the production build are a known main issue (#56), not stickers.
    if (m.type() === 'error' && !/^Executing inline script violates the following Content Security Policy/.test(m.text())) errors.push(m.text())
  })
  return errors
}

async function openSample(page: Page) {
  await page.goto('./')
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('transcript')).toBeVisible({ timeout: 60_000 })
}

/** Open Style → Overlays (by the tab's position, so it works in every language). */
async function openOverlays(page: Page, scope = page.locator('body')) {
  await scope.getByRole('radio', { name: /^(Overlays|ওভারলে|ओवरले)$/ }).first().click()
  await expect(scope.getByTestId('stickers-section')).toBeVisible()
}

async function axe(page: Page, include: string) {
  const r = await new AxeBuilder({ page }).include(include).analyze()
  return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`)
}

/** Page position of a point given in preview-canvas pixels. */
async function canvasPoint(page: Page, px: number, py: number): Promise<{ x: number; y: number }> {
  const canvas = page.getByTestId('preview-canvas')
  const box = (await canvas.boundingBox())!
  const [w, h] = await canvas.evaluate((c: HTMLCanvasElement) => [c.width, c.height])
  return { x: box.x + (px / w) * box.width, y: box.y + (py / h) * box.height }
}

test('animated picker → sticker on the preview and timeline lane → scale and rotate handles', async ({ page }) => {
  const errors = watch(page)
  await openSample(page)
  await openOverlays(page)
  // The picker opens on the animated set; the Noto file and the player load on demand.
  await expect(page.getByRole('radiogroup', { name: 'Sticker type' }).getByRole('radio', { name: 'Animated' })).toHaveAttribute('aria-checked', 'true')
  const noto = page.waitForResponse((r) => r.url().includes('/stickers/noto/1f525.json') && r.ok())
  const wasm = page.waitForResponse((r) => /dotlottie-player.*\.wasm/.test(r.url()) && r.ok())
  await page.getByRole('button', { name: 'Add animated fire sticker' }).click()
  await Promise.all([noto, wasm])
  const item = page.getByTestId('sticker-item')
  await expect(item).toHaveCount(1)
  await expect(item).toContainText('Animated')
  await expect(page.getByTestId('sticker-credit')).toContainText('CC BY 4.0')

  // Timeline lane, keyboard-reachable and labelled.
  const lane = page.getByTestId('sticker-lane-item')
  await expect(lane).toHaveCount(1)
  await expect(lane).toHaveAttribute('aria-label', /Sticker .*fire|Sticker 🔥/)
  await lane.focus()
  await expect(lane).toBeFocused()

  // Seek inside the sticker and let the pop-in finish.
  await page.waitForTimeout(800)
  const [W, H] = await page.getByTestId('preview-canvas').evaluate((c: HTMLCanvasElement) => [c.width, c.height])
  // Default sticker: x 0.32, y 0.32, size 0.16 of the shorter side; the selection box is 1.2 × that.
  const half = 0.16 * Math.min(W, H) * 0.6
  const cx = 0.32 * W
  const cy = 0.32 * H

  // Drag the corner (scale) handle outwards: the sticker grows.
  let p = await canvasPoint(page, cx + half, cy + half)
  await page.mouse.move(p.x, p.y)
  await page.mouse.down()
  await page.mouse.move(p.x + 30, p.y + 30, { steps: 5 })
  await page.mouse.up()
  // The size follows the handle. (The redraw itself is covered by the export e2e: reading the paused
  // preview canvas back after a drag is unreliable on CI runners, see styles-v3.spec.ts on main.)
  await expect.poll(async () => Number(await item.getByRole('slider', { name: 'Size' }).inputValue())).toBeGreaterThan(0.16)

  // Drag the rotate handle (above the top edge) to the right: the rotation readout follows.
  const sizeNow = Number(await item.getByRole('slider', { name: 'Size' }).inputValue())
  expect(sizeNow).toBeGreaterThan(0.16)
  const h2 = sizeNow * Math.min(W, H) * 0.6
  p = await canvasPoint(page, cx, cy - h2 - Math.max(16, h2 * 0.45))
  const c = await canvasPoint(page, cx, cy)
  await page.mouse.move(p.x, p.y)
  await page.mouse.down()
  await page.mouse.move(c.x + 60, c.y, { steps: 6 })
  await page.mouse.up()
  const rot = Number(await item.getByRole('slider', { name: 'Rotation' }).inputValue())
  expect(rot).toBeGreaterThan(60)
  expect(rot).toBeLessThan(120)
  expect(errors).toEqual([])
})

test('Lottie import: a valid file is added, a file with outside images is refused', async ({ page }) => {
  const errors = watch(page)
  await openSample(page)
  await openOverlays(page)
  await page.getByTestId('sticker-import-input').setInputFiles(join(process.cwd(), 'e2e/fixtures/spin-box.lottie.json'))
  await expect(page.getByTestId('toast').last()).toContainText('Added')
  await expect(page.getByTestId('sticker-item')).toHaveCount(1)
  await expect(page.getByTestId('sticker-lane-item')).toHaveCount(1)
  await page.getByTestId('sticker-import-input').setInputFiles(join(process.cwd(), 'e2e/fixtures/external-asset.lottie.json'))
  await expect(page.getByTestId('toast').last()).toContainText('outside')
  await expect(page.getByTestId('sticker-item')).toHaveCount(1)
  // Removing the sticker drops the imported file too (and the lane).
  await page.getByTestId('sticker-remove').click()
  await expect(page.getByTestId('sticker-item')).toHaveCount(0)
  await expect(page.getByTestId('sticker-lane')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('keyword emoji: style default / on / off and the animate switch', async ({ page }) => {
  const errors = watch(page)
  await openSample(page)
  await openOverlays(page)
  const kw = page.getByTestId('keyword-emoji')
  const group = kw.getByRole('radiogroup', { name: 'Keyword emoji' })
  await expect(group.getByRole('radio', { name: 'Style default' })).toHaveAttribute('aria-checked', 'true')
  await group.getByRole('radio', { name: 'Off' }).click()
  await expect(group.getByRole('radio', { name: 'Off' })).toHaveAttribute('aria-checked', 'true')
  await group.getByRole('radio', { name: 'On' }).click()
  await expect(group.getByRole('radio', { name: 'On' })).toHaveAttribute('aria-checked', 'true')
  const sw = kw.getByRole('switch', { name: /Animate keyword emoji/ })
  await sw.check({ force: true })
  await expect(sw).toBeChecked()
  // Survives a reload (saved with the project): wait for the debounced autosave, then reopen the
  // project from the crash-restore banner.
  await expect(page.getByText('Saved', { exact: true }).first()).toBeVisible()
  await page.reload()
  await page.getByTestId('restore-banner').getByTestId('restore-open').click()
  await expect(page.getByTestId('transcript')).toBeVisible({ timeout: 60_000 })
  await openOverlays(page)
  await expect(page.getByTestId('keyword-emoji').getByRole('radio', { name: 'On' })).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByTestId('keyword-emoji').getByRole('switch')).toBeChecked()
  expect(errors).toEqual([])
})

for (const [lang, labels] of [
  ['bn', ['স্টিকারের ধরন', 'অ্যানিমেটেড', 'ইমোজি', 'Lottie আমদানি', 'কিওয়ার্ড ইমোজি']],
  ['hi', ['स्टिकर का प्रकार', 'एनिमेटेड', 'कीवर्ड इमोजी']],
] as const) {
  test(`sticker UI is translated (${lang})`, async ({ page }) => {
    const errors = watch(page)
    await page.addInitScript((l) => localStorage.setItem('oc:locale', l), lang)
    await openSample(page)
    await openOverlays(page)
    const section = page.getByTestId('stickers-section')
    // labels[0] is the picker's accessible name (aria-label), the rest are visible text.
    await expect(section.getByRole('radiogroup', { name: labels[0] })).toBeVisible()
    for (const l of labels.slice(1)) await expect(section).toContainText(l)
    expect(errors).toEqual([])
  })
}

test('stickers section has no serious axe violations', async ({ page }) => {
  await openSample(page)
  await openOverlays(page)
  await page.getByTestId('sticker-anim-1f680').click()
  await expect(page.getByTestId('sticker-item')).toHaveCount(1)
  expect(await axe(page, '[data-testid="stickers-section"]')).toEqual([])
  expect(await axe(page, '[data-testid="sticker-lane"]')).toEqual([])
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test('animated sticker from the bottom sheet, nothing overflows', async ({ page }) => {
    const errors = watch(page)
    await openSample(page)
    await page.getByTestId('sheet-tab-style').click()
    const sheet = page.getByTestId('bottom-sheet')
    await openOverlays(page, sheet)
    await sheet.getByTestId('sticker-anim-1f525').click()
    await expect(sheet.getByTestId('sticker-item')).toHaveCount(1)
    for (const id of ['sticker-animated-grid', 'sticker-import', 'keyword-emoji']) {
      const box = await sheet.getByTestId(id).boundingBox()
      expect(box, id).not.toBeNull()
      expect(box!.x + box!.width, id).toBeLessThanOrEqual(391)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    await page.screenshot({ path: test.info().outputPath('stickers-mobile.png') })
    expect(errors).toEqual([])
  })
})
