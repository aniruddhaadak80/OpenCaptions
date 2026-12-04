import AxeBuilder from '@axe-core/playwright'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test, UNPACKED, workerFile } from './fixtures'

const SHOTS = resolve(import.meta.dirname, '../../../test-results/extension-shots')

test('the service worker loads with the built manifest', async ({ sw, extensionId }) => {
  expect(extensionId).toMatch(/^[a-p]{32}$/)
  const manifest = await sw.evaluate(() => chrome.runtime.getManifest() as { permissions: string[]; version: string })
  expect([...manifest.permissions].sort()).toEqual(['activeTab', 'offscreen', 'scripting', 'storage', 'tabCapture'])
  const pkg = JSON.parse(readFileSync(resolve(UNPACKED, '../../package.json'), 'utf8')) as { version: string }
  expect(manifest.version).toBe(pkg.version)
})

test('popup: localised controls, privacy note, no a11y violations, no console errors', async ({ context, extensionId }) => {
  const page = await context.newPage()
  const errors: string[] = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setViewportSize({ width: 360, height: 640 })
  await page.goto(`chrome-extension://${extensionId}/popup/popup.html`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Live captions for this tab')
  await expect(page.getByRole('button', { name: 'Start captions' })).toBeVisible()
  await expect(page.getByRole('status').first()).toHaveText('Captions are off.')
  const lang = page.getByLabel('Spoken language')
  await expect(lang.locator('option').first()).toHaveText('Auto-detect')
  expect(await lang.locator('option').count()).toBeGreaterThan(90)
  expect(await page.getByLabel('Caption style').locator('option').count()).toBeGreaterThan(30)
  await expect(page.getByText(/transcribed on your device and never leaves it/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Download SRT' })).toBeDisabled()
  // Settings persist.
  await page.getByLabel('Caption style').selectOption('karaoke')
  await page.getByLabel('Spoken language').selectOption('bn')
  await page.reload()
  await expect(page.getByLabel('Caption style')).toHaveValue('karaoke')
  await expect(page.getByLabel('Spoken language')).toHaveValue('bn')
  const axe = await new AxeBuilder({ page }).analyze()
  expect(axe.violations.map((v) => v.id)).toEqual([])
  await page.screenshot({ path: `${SHOTS}/popup.png` })
  expect(errors).toEqual([])
})

test('the app engine worker starts under the extension CSP and rejects malformed requests', async ({ context, extensionId }) => {
  const page = await context.newPage()
  const errors: string[] = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await page.goto(`chrome-extension://${extensionId}/offscreen/offscreen.html`)
  const reply = await page.evaluate(
    (url) =>
      new Promise<unknown>((resolveReply, reject) => {
        const w = new Worker(url, { type: 'module' })
        w.onmessage = (e) => resolveReply(e.data)
        w.onerror = (e) => reject(new Error(e.message))
        w.postMessage({ id: 7, type: 'transcribe', audio: 'not audio' })
      }),
    `/${workerFile()}`,
  )
  expect(reply).toEqual({ id: 7, type: 'error', message: 'Malformed engine request' })
  expect(errors.filter((e) => /Content Security Policy/i.test(e))).toEqual([])
})

test('content script draws styled captions over the page video and stays click-through', async ({ context, pageUrl }) => {
  const page = await context.newPage()
  // Run the built content script in the page with a stand-in for the chrome.runtime it talks to.
  await page.addInitScript(() => {
    const listeners: ((m: unknown, s: unknown) => void)[] = []
    ;(window as unknown as { chrome: unknown }).chrome = {
      runtime: { id: 'test-ext', onMessage: { addListener: (cb: (m: unknown, s: unknown) => void) => listeners.push(cb) }, sendMessage: async () => undefined },
      i18n: { getMessage: (k: string, s?: string[]) => (k === 'overlayListening' ? 'OpenCaptions is listening…' : `${k}${s ? ` ${s.join(' ')}` : ''}`) },
    }
    ;(window as unknown as { __oc: (m: unknown, id?: string) => void }).__oc = (m, id = 'test-ext') => listeners.forEach((cb) => cb(m, { id }))
  })
  await page.goto(pageUrl)
  await page.addScriptTag({ content: readFileSync(resolve(UNPACKED, 'content.js'), 'utf8') })
  const video = page.locator('#v')
  const box = (await video.boundingBox())!
  const before = await page.screenshot({ clip: box })

  const settings = { language: 'en', model: 'tiny', styleId: 'hormozi', size: 1.3, position: 0.82, translateTo: '' }
  // The page forbids web fonts (font-src 'none'); the overlay's fonts arrive as bytes instead.
  const font = { family: 'Montserrat', weight: '100 900', data: readFileSync(resolve(UNPACKED, 'fonts/montserrat-latin-900-normal.woff2')).toString('base64') }
  await page.evaluate(([s, f]) => {
    const oc = (window as unknown as { __oc: (m: unknown, id?: string) => void }).__oc
    oc({ to: 'content', type: 'show', settings: s, fonts: [f] })
    oc({ to: 'content', type: 'status', status: { state: 'listening' } })
    // A message from another extension id is ignored.
    oc({ to: 'content', type: 'hide' }, 'someone-else')
  }, [settings, font] as const)
  await expect(page.locator('opencaptions-overlay')).toHaveCount(1)
  await expect
    .poll(() => page.evaluate(() => [...document.fonts].some((f) => f.family.replace(/"/g, '') === 'Montserrat' && f.status === 'loaded')))
    .toBe(true)

  await page.evaluate(() => {
    const oc = (window as unknown as { __oc: (m: unknown) => void }).__oc
    const words = ['this', 'graph', 'has', 'five', 'nodes', 'and', 'seven', 'edges'].map((text, i) => ({ id: `l${i}`, text, start: 0.3 + i * 0.35, end: 0.6 + i * 0.35 }))
    oc({ to: 'content', type: 'words', words, captureNowSec: 0.9, language: 'en' })
  })
  await page.waitForTimeout(1500)
  const during = await page.screenshot({ clip: box })
  expect(Buffer.compare(before, during)).not.toBe(0)
  await page.screenshot({ path: `${SHOTS}/overlay-video.png`, clip: { x: box.x - 20, y: box.y - 20, width: box.width + 40, height: box.height + 40 } })

  // Captions sit inside the video box: the area below the video is unchanged.
  const below = { x: box.x, y: box.y + box.height + 2, width: box.width, height: 30 }
  const belowNow = await page.screenshot({ clip: below })
  await page.evaluate(() => (window as unknown as { __oc: (m: unknown) => void }).__oc({ to: 'content', type: 'hide' }))
  await expect(page.locator('opencaptions-overlay')).toHaveCount(0)
  expect(Buffer.compare(belowNow, await page.screenshot({ clip: below }))).toBe(0)

  // Click-through while shown: the page still receives clicks on the video.
  await page.evaluate((s) => (window as unknown as { __oc: (m: unknown) => void }).__oc({ to: 'content', type: 'show', settings: s, fonts: [] }), settings)
  await page.evaluate(() => document.getElementById('v')!.addEventListener('click', () => document.title = 'clicked'))
  await video.click()
  await expect(page).toHaveTitle('clicked')
})

test('translation line uses the on-device Translator API when the browser has it', async ({ context, pageUrl }) => {
  const page = await context.newPage()
  await page.addInitScript(() => {
    const listeners: ((m: unknown, s: unknown) => void)[] = []
    const sent: unknown[] = []
    ;(window as unknown as Record<string, unknown>).chrome = {
      runtime: { id: 'x', onMessage: { addListener: (cb: (m: unknown, s: unknown) => void) => listeners.push(cb) }, sendMessage: async (m: unknown) => void sent.push(m) },
      i18n: { getMessage: (k: string) => k },
    }
    ;(window as unknown as Record<string, unknown>).Translator = {
      availability: async () => 'available',
      create: async () => ({ translate: async (t: string) => `[en] ${t}` }),
    }
    ;(window as unknown as Record<string, unknown>).__sent = sent
    ;(window as unknown as Record<string, unknown>).__oc = (m: unknown) => listeners.forEach((cb) => cb(m, { id: 'x' }))
  })
  await page.goto(pageUrl)
  await page.addScriptTag({ content: readFileSync(resolve(UNPACKED, 'content.js'), 'utf8') })
  const bengali = { family: 'Noto Sans Bengali', weight: '100 900', data: readFileSync(resolve(UNPACKED, 'fonts/noto-sans-bengali-bengali-700-normal.woff2')).toString('base64') }
  await page.evaluate((font) => {
    const oc = (window as unknown as { __oc: (m: unknown) => void }).__oc
    oc({ to: 'content', type: 'show', settings: { language: 'bn', model: 'tiny', styleId: 'minimal', size: 1, position: 0.82, translateTo: 'en' }, fonts: [font] })
    const words = ['আমি', 'আজ', 'বাজারে', 'যাব।', 'তুমি', 'আসবে?'].map((text, i) => ({ id: `l${i}`, text, start: i * 0.4, end: i * 0.4 + 0.3 }))
    oc({ to: 'content', type: 'words', words, captureNowSec: 2.6, language: 'bn' })
    oc({ to: 'content', type: 'words', words: [{ id: 'l9', text: 'হ্যাঁ।', start: 3, end: 3.3 }], captureNowSec: 3.5, language: 'bn' })
  }, bengali)
  await expect
    .poll(async () => page.evaluate(() => JSON.stringify((window as unknown as { __sent: unknown[] }).__sent)), { timeout: 8000 })
    .toContain('[en] আমি আজ বাজারে যাব।')
  await page.waitForTimeout(300)
  const box = (await page.locator('#v').boundingBox())!
  await page.screenshot({ path: `${SHOTS}/overlay-translation.png`, clip: box })
})

test.describe('in Bengali', () => {
  test.use({ uiLang: 'bn' })
  test('popup follows the browser language', async ({ context, extensionId }) => {
    const page = await context.newPage()
    await page.setViewportSize({ width: 360, height: 640 })
    await page.goto(`chrome-extension://${extensionId}/popup/popup.html`)
    await expect(page.locator('html')).toHaveAttribute('lang', 'bn')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('এই ট্যাবের লাইভ ক্যাপশন')
    await expect(page.getByRole('button', { name: 'ক্যাপশন শুরু করুন' })).toBeVisible()
    // The bundled Noto Sans Bengali face is used (not a missing-glyph fallback).
    // The heading uses the bundled Noto Sans Bengali face, and it has loaded (no missing-glyph boxes).
    await expect(page.getByRole('heading', { level: 1 })).toHaveCSS('font-family', /Noto Sans Bengali/)
    await expect
      .poll(() => page.evaluate(() => [...document.fonts].some((f) => f.family.replace(/"/g, '') === 'Noto Sans Bengali' && f.status === 'loaded')))
      .toBe(true)
    const axe = await new AxeBuilder({ page }).analyze()
    expect(axe.violations.map((v) => v.id)).toEqual([])
    await page.screenshot({ path: `${SHOTS}/popup-bn.png` })
  })
})
