import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import { faceClip, longClip } from './ai-media'
import { skipTour } from './helpers'

/** Templates gallery, auto chapters + YouTube description, thumbnail generator (production build, no model downloads). */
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

async function seriousViolations(page: Page, include: string) {
  const r = await new AxeBuilder({ page }).include(include).analyze()
  return r.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`)
}

async function openSample(page: Page) {
  await page.goto('./')
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('transcript')).toContainText('Americans', { timeout: 60_000 })
}

async function openTemplates(page: Page) {
  await page.getByTestId('panel-style').click()
  await page.getByRole('radio', { name: 'Templates' }).click()
  await expect(page.getByTestId('template-gallery')).toBeVisible()
}

/** Width and height from a PNG's IHDR chunk. */
function pngSize(path: string): { width: number; height: number } {
  const b = readFileSync(path)
  expect(b.subarray(1, 4).toString()).toBe('PNG')
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) }
}

test('templates: 12+ niche looks, search and filter, one click applies everything, undo restores', async ({ page }) => {
  const { errors, external } = watch(page)
  await openSample(page)
  await openTemplates(page)
  const cards = page.locator('[data-testid^="template-"][role="radio"]')
  expect(await cards.count()).toBeGreaterThanOrEqual(12)

  await page.getByTestId('template-search').fill('podcast')
  await expect(page.getByTestId('template-podcast-clip')).toBeVisible()
  await expect(page.getByTestId('template-gaming-hype')).toHaveCount(0)
  await page.getByTestId('template-search').fill('')
  await page.getByTestId('template-filter-indic').click()
  await expect(cards).toHaveCount(2)
  await expect(page.getByTestId('template-bangla-creator')).toBeVisible()
  await page.getByTestId('template-filter-all').click()

  // Hovering animates the thumbnail (the canvas changes between frames).
  const card = page.getByTestId('template-gaming-hype')
  await card.hover()
  const canvas = card.locator('canvas')
  const a = await canvas.evaluate((c: HTMLCanvasElement) => c.toDataURL())
  await page.waitForTimeout(600)
  const b = await canvas.evaluate((c: HTMLCanvasElement) => c.toDataURL())
  expect(a).not.toBe(b)

  await card.click()
  await expect(card).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByTestId('template-note')).toContainText('Gaming hype')
  // The look reached every part of the project.
  await page.getByRole('radio', { name: 'Styles' }).click()
  await expect(page.getByTestId('style-arcade')).toHaveAttribute('aria-checked', 'true')
  await page.getByTestId('panel-ai').click()
  await expect(page.getByTestId('ai-zoom').locator('input')).toBeChecked()
  await page.getByTestId('panel-audio').click()
  await expect(page.getByTestId('audio-music').getByRole('switch').first()).toBeChecked()
  await expect(page.getByTestId('audio-bed-upbeat')).toHaveAttribute('aria-checked', 'true')

  // One undo step reverts the whole look.
  await page.keyboard.press('ControlOrMeta+z')
  await page.getByTestId('panel-style').click()
  await expect(page.getByTestId('style-hormozi')).toHaveAttribute('aria-checked', 'true')

  await page.getByRole('radio', { name: 'Templates' }).click()
  expect(await seriousViolations(page, '[data-testid="template-gallery"]')).toEqual([])
  expect(external).toEqual([])
  expect(errors).toEqual([])
})

test('templates: save your own, export JSON, delete, import it back; bad files are rejected', async ({ page }) => {
  const { errors } = watch(page)
  await openSample(page)
  await openTemplates(page)
  await page.getByTestId('template-news-brief').click()
  await page.getByTestId('template-name').fill('My news look')
  await page.getByTestId('template-save').click()
  await expect(page.getByTestId('template-note')).toContainText('My news look')
  await page.getByTestId('template-filter-mine').click()
  const mine = page.locator('[data-testid^="template-my-"][role="radio"]')
  await expect(mine).toHaveCount(1)

  const dl = page.waitForEvent('download')
  await page.getByTestId('template-export-all').click()
  const file = test.info().outputPath('mine.octemplate.json')
  await (await dl).saveAs(file)
  const json = JSON.parse(readFileSync(file, 'utf8'))
  expect(json.kind).toBe('opencaptions/template')
  expect(json.templates[0]).toMatchObject({ name: 'My news look', look: { styleId: 'headline' } })

  const id = await mine.first().getAttribute('data-testid')
  await page.getByTestId(id!.replace('template-', 'template-delete-')).click()
  await expect(page.getByTestId('template-empty')).toBeVisible()

  await page.getByTestId('template-import').setInputFiles(file)
  await expect(page.getByTestId('template-note')).toContainText('Imported 1')
  await expect(mine).toHaveCount(1)
  await expect(mine.first()).toHaveAttribute('aria-checked', 'true')

  // Saved templates survive a reload.
  // The reload lands on the landing with the crash-restore banner (#40): reopen the project from it.
  await page.reload()
  await page.getByTestId('restore-open').click()
  await expect(page.getByTestId('transcript')).toBeVisible({ timeout: 60_000 })
  await openTemplates(page)
  await page.getByTestId('template-filter-mine').click()
  await expect(mine).toHaveCount(1)

  const bad = test.info().outputPath('bad.json')
  writeFileSync(bad, JSON.stringify({ kind: 'something-else' }))
  await page.getByTestId('template-import').setInputFiles(bad)
  await expect(page.getByTestId('template-note')).toContainText('not an OpenCaptions template')
  expect(errors).toEqual([])
})

test('chapters: YouTube timestamps and a description, generated on-device without downloads', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const { errors, external } = watch(page)
  const { video, srt } = longClip()
  await page.goto('./')
  await page.getByTestId('file-input').setInputFiles(video)
  await expect(page.getByTestId('preview-canvas')).toBeVisible()
  await page.getByTestId('import-captions').setInputFiles(srt)
  await expect(page.getByTestId('transcript')).toContainText('secret')
  await page.getByTestId('panel-ai').click()
  await page.getByTestId('chapters-generate').click()
  const items = page.getByTestId('chapter')
  await expect(items.first()).toBeVisible()
  expect(await items.count()).toBeGreaterThanOrEqual(3)
  await expect(items.first()).toContainText('0:00')
  await expect(page.getByTestId('chapters-warning')).toHaveCount(0)

  const desc = await page.getByTestId('description-text').inputValue()
  expect(desc).toContain('Chapters\n0:00 Intro')
  expect(desc.match(/^\d+:\d\d /gm)!.length).toBeGreaterThanOrEqual(3)
  expect(desc).toMatch(/#\w+/)

  // Renaming a chapter updates the description; copy puts it on the clipboard.
  await page.getByRole('textbox', { name: 'Chapter 2 title' }).fill('The notification trick')
  await expect(page.getByTestId('description-text')).toHaveValue(/\d:\d\d The notification trick/)
  await page.getByTestId('description-copy').click()
  await expect(page.getByTestId('description-copy')).toContainText('Copied')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('The notification trick')

  expect(await seriousViolations(page, '[data-testid="chapters-section"]')).toEqual([])
  expect(external).toEqual([])
  expect(errors).toEqual([])
})

test('thumbnail: best frame with the face, hook title, PNG 1280×720 and 1080×1920', async ({ page }) => {
  const { errors, external } = watch(page)
  await page.goto('./')
  await page.getByTestId('file-input').setInputFiles(faceClip())
  await expect(page.getByTestId('preview-canvas')).toBeVisible()
  await page.getByTestId('panel-ai').click()
  const section = page.getByTestId('thumbnail-section')
  await section.scrollIntoViewIfNeeded()
  await page.getByTestId('thumb-find').click()
  await expect(page.getByTestId('thumb-candidates')).toBeVisible({ timeout: 120_000 })
  const frames = page.getByTestId('thumb-candidates').getByRole('radio')
  expect(await frames.count()).toBeGreaterThanOrEqual(3)
  await expect(frames.first()).toHaveAttribute('aria-checked', 'true')
  // The face fixture is found (☺ marker on the best frame).
  await expect(frames.first()).toContainText('☺')

  await page.getByTestId('thumb-title').fill('THIS CHANGED EVERYTHING')
  await page.getByTestId('thumb-look-boxed').click()
  // The preview shows the yellow title boxes.
  await expect
    .poll(() =>
      page.getByTestId('thumb-canvas').evaluate((c: HTMLCanvasElement) => {
        const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
        let n = 0
        for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] > 170 && d[i + 2] < 90) n++
        return n
      }),
    )
    .toBeGreaterThan(500)

  for (const [fmt, w, h] of [
    ['landscape', 1280, 720],
    ['portrait', 1080, 1920],
  ] as const) {
    const dl = page.waitForEvent('download')
    await page.getByTestId(`thumb-export-${fmt}`).click()
    const d = await dl
    expect(d.suggestedFilename()).toMatch(new RegExp(`thumbnail-${w}x${h}\\.png$`))
    const path = test.info().outputPath(d.suggestedFilename())
    await d.saveAs(path)
    expect(pngSize(path)).toEqual({ width: w, height: h })
  }
  await page.getByTestId('thumbnail-section').screenshot({ path: test.info().outputPath('thumbnail-section.png') })
  expect(await seriousViolations(page, '[data-testid="thumbnail-section"]')).toEqual([])
  expect(external).toEqual([])
  expect(errors).toEqual([])
})

test.describe('mobile', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('templates in the Style sheet, in Bengali', async ({ page }) => {
    const { errors } = watch(page)
    await page.addInitScript(() => localStorage.setItem('oc:locale', 'bn'))
    await page.goto('./')
    await page.getByTestId('open-sample').click()
    await expect(page.getByTestId('transcript')).toBeVisible({ timeout: 60_000 })
    await page.getByTestId('sheet-tab-style').click()
    const sheet = page.getByTestId('bottom-sheet')
    await sheet.getByRole('radio', { name: 'টেমপ্লেট' }).click()
    await expect(sheet.getByTestId('template-gallery')).toBeVisible()
    await sheet.getByTestId('template-bangla-creator').click()
    await expect(sheet.getByTestId('template-bangla-creator')).toHaveAttribute('aria-checked', 'true')
    await expect(sheet.getByTestId('template-note')).toContainText('বাংলা ক্রিয়েটর')
    await page.screenshot({ path: test.info().outputPath('templates-mobile-bn.png') })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    expect(errors).toEqual([])
  })
})
