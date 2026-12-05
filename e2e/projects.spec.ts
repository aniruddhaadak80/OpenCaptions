import { expect, test, type Browser, type Page } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import { deflateRawSync } from 'node:zlib'
import { skipTour } from './helpers'

/**
 * .ocproj project files, crash restore, caption import from other tools (ASS / CapCut) and
 * Content Credentials on MP4 export. Runs against the production build.
 */

test.beforeEach(({ page }) => skipTour(page))

async function openVideoWithCaptions(page: Page) {
  await page.goto('./')
  await page.getByTestId('file-input').setInputFiles('e2e/fixtures/tiny.mp4')
  await expect(page.getByTestId('preview-canvas')).toBeVisible()
  await page.getByTestId('import-captions').setInputFiles('e2e/fixtures/tiny.srt')
  await expect(page.getByTestId('transcript')).toContainText('OpenCaptions')
}

async function saveProject(page: Page, includeVideo: boolean): Promise<string> {
  await page.getByTestId('open-save-project').click()
  const dialog = page.getByTestId('save-project-dialog')
  await expect(dialog).toBeVisible()
  const toggle = dialog.getByRole('switch')
  if ((await toggle.isChecked()) !== includeVideo) await toggle.click({ force: true })
  const dl = page.waitForEvent('download')
  await dialog.getByTestId('save-project-download').click()
  const file = await dl
  expect(file.suggestedFilename()).toMatch(/\.ocproj$/)
  const out = test.info().outputPath(`${includeVideo ? 'with' : 'without'}-video.ocproj`)
  await file.saveAs(out)
  return out
}

/** A fresh browser context: empty IndexedDB, as on another device. */
async function freshPage(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })
  const page = await ctx.newPage()
  await skipTour(page)
  return page
}

test('save a project with its video and open it on another "device"', async ({ page, browser }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await openVideoWithCaptions(page)
  await page.getByRole('textbox', { name: /project name/i }).fill('Round trip')
  const path = await saveProject(page, true)
  const bytes = readFileSync(path)
  expect(bytes.subarray(0, 2).toString('ascii')).toBe('PK')
  expect(bytes.includes(Buffer.from('project.json'))).toBe(true)
  expect(bytes.includes(Buffer.from('media/tiny.mp4'))).toBe(true)

  const other = await freshPage(browser)
  other.on('pageerror', (e) => errors.push(e.message))
  await other.goto('./')
  await other.getByTestId('project-file-input').setInputFiles(path)
  await expect(other.getByTestId('preview-canvas')).toBeVisible()
  await expect(other.getByTestId('transcript')).toContainText('smoke')
  await expect(other.getByRole('textbox', { name: /project name/i })).toHaveValue('Round trip')
  await other.context().close()
  expect(errors).toEqual([])
})

test('a project saved without video asks for the clip, then opens', async ({ page, browser }) => {
  await openVideoWithCaptions(page)
  const path = await saveProject(page, false)
  expect(readFileSync(path).includes(Buffer.from('media/'))).toBe(false)

  const other = await freshPage(browser)
  await other.goto('./')
  await other.getByTestId('open-project-file').click()
  await other.getByTestId('project-file-input').setInputFiles(path)
  await expect(other.getByTestId('relink-panel')).toBeVisible()
  await other.getByTestId('file-input').setInputFiles('e2e/fixtures/tiny.mp4')
  await expect(other.getByTestId('transcript')).toContainText('OpenCaptions')
  await other.context().close()
})

/** A ZIP whose only entry tries to escape its folder. */
function zipSlip(): Buffer {
  const name = Buffer.from('../../evil.sh')
  const data = deflateRawSync(Buffer.from('echo pwned'))
  const lh = Buffer.alloc(30)
  lh.writeUInt32LE(0x04034b50, 0)
  lh.writeUInt16LE(8, 8)
  lh.writeUInt32LE(data.length, 18)
  lh.writeUInt32LE(10, 22)
  lh.writeUInt16LE(name.length, 26)
  const cd = Buffer.alloc(46)
  cd.writeUInt32LE(0x02014b50, 0)
  cd.writeUInt16LE(8, 10)
  cd.writeUInt32LE(data.length, 20)
  cd.writeUInt32LE(10, 24)
  cd.writeUInt16LE(name.length, 28)
  const body = Buffer.concat([lh, name, data])
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(1, 8)
  eocd.writeUInt16LE(1, 10)
  eocd.writeUInt32LE(cd.length + name.length, 12)
  eocd.writeUInt32LE(body.length, 16)
  return Buffer.concat([body, cd, name, eocd])
}

test('a malicious project file is refused with a clear message', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const evil = test.info().outputPath('evil.ocproj')
  writeFileSync(evil, zipSlip())
  await page.goto('./')
  await page.getByTestId('project-file-input').setInputFiles(evil)
  await expect(page.getByTestId('landing-error')).toContainText('Unsafe path')
  await expect(page.getByTestId('dropzone')).toBeVisible()
  expect(errors).toEqual([])
})

test('reopens the project that was open when the tab went away', async ({ page }) => {
  await openVideoWithCaptions(page)
  await page.getByRole('textbox', { name: /project name/i }).fill('Crashy')
  await expect(page.locator('header').getByText('Saved', { exact: true })).toBeVisible()
  await page.reload()
  const banner = page.getByTestId('restore-banner')
  await expect(banner).toContainText('Crashy')
  await banner.getByTestId('restore-open').click()
  await expect(page.getByTestId('transcript')).toContainText('OpenCaptions')
  // Leaving through the app clears the mark: no banner next time.
  await page.getByRole('button', { name: /home/i }).first().click()
  await page.reload()
  await expect(page.getByTestId('dropzone')).toBeVisible()
  await expect(page.getByTestId('restore-banner')).toHaveCount(0)
})

test('imports ASS karaoke and CapCut drafts', async ({ page }) => {
  await page.goto('./')
  await page.getByTestId('file-input').setInputFiles('e2e/fixtures/tiny.mp4')
  await expect(page.getByTestId('preview-canvas')).toBeVisible()
  const ass = test.info().outputPath('submagic.ass')
  writeFileSync(
    ass,
    '[Script Info]\nScriptType: v4.00+\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:00.20,0:00:01.80,Default,,0,0,0,,{\\k40}Karaoke {\\k60}words {\\k40}here\n',
  )
  await page.getByTestId('import-captions').setInputFiles(ass)
  await expect(page.getByTestId('transcript')).toContainText('Karaoke')
  const draft = test.info().outputPath('draft_content.json')
  writeFileSync(
    draft,
    JSON.stringify({
      materials: { texts: [{ id: 't1', content: JSON.stringify({ text: 'হ্যালো CapCut বন্ধুরা' }) }] },
      tracks: [{ type: 'text', segments: [{ material_id: 't1', target_timerange: { start: 200_000, duration: 2_000_000 } }] }],
    }),
  )
  await page.getByTestId('import-captions').setInputFiles(draft)
  await expect(page.getByTestId('transcript')).toContainText('বন্ধুরা')
})

test('MP4 export with Content Credentials', async ({ page }) => {
  test.setTimeout(240_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await openVideoWithCaptions(page)
  await page.getByTestId('open-export').click()
  const section = page.getByTestId('c2pa-section')
  await section.getByRole('switch').click({ force: true })
  await section.getByTestId('c2pa-ai-voice').check()
  await page.getByRole('radio', { name: '720p' }).click()
  await page.getByTestId('export-start').click()
  await expect(page.getByTestId('export-done')).toBeVisible({ timeout: 180_000 })
  await expect(page.getByTestId('c2pa-added')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('c2pa-export-done.png') })
  const dl = page.waitForEvent('download')
  await page.getByTestId('download-mp4').click()
  const out = test.info().outputPath('signed.mp4')
  await (await dl).saveAs(out)
  const bytes = readFileSync(out)
  expect(bytes.subarray(4, 8).toString('ascii')).toBe('ftyp')
  // The JUMBF manifest store is embedded with our custom assertion and the AI-voice action.
  expect(bytes.includes(Buffer.from('c2pa'))).toBe(true)
  expect(bytes.includes(Buffer.from('org.opencaptions.export'))).toBe(true)
  expect(bytes.includes(Buffer.from('trainedAlgorithmicMedia'))).toBe(true)
  expect(errors).toEqual([])
})

test.describe('mobile', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

  test('save dialog and open-project button work on a phone, in Bengali', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('oc:locale', 'bn'))
    await page.goto('./')
    await expect(page.getByTestId('open-project-file')).toContainText('প্রজেক্ট ফাইল খুলুন')
    await page.getByTestId('file-input').setInputFiles('e2e/fixtures/tiny.mp4')
    await expect(page.getByTestId('preview-canvas')).toBeVisible()
    await page.getByTestId('open-save-project').click()
    await expect(page.getByTestId('save-project-dialog')).toContainText('ভিডিও সঙ্গে রাখুন')
    await page.screenshot({ path: test.info().outputPath('mobile-save-dialog-bn.png') })
  })
})
