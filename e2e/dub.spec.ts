import { expect, test, type Page } from '@playwright/test'
import { skipTour } from './helpers'

/**
 * AI dubbing UI. A fake Chrome Translator and the synthetic test voice (window.__OC_FAKE_TTS__)
 * stand in for the real models, so nothing is downloaded and no request leaves localhost.
 */
test.setTimeout(180_000)

function fakes(page: Page) {
  return page.addInitScript(() => {
    ;(window as unknown as { __OC_FAKE_TTS__: boolean }).__OC_FAKE_TTS__ = true
    ;(window as unknown as { Translator: unknown }).Translator = {
      availability: async () => 'available',
      create: async () => ({ translate: async (t: string) => `नमस्ते ${t}`, destroy() {} }),
    }
  })
}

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

test.beforeEach(async ({ page }) => {
  await skipTour(page)
  await fakes(page)
})

test('dub the sample into Hindi: translated lines, AI voice in the preview, original ducked, always labelled', async ({ page }) => {
  const { errors, external } = watch(page)
  await openSample(page)
  await page.keyboard.press('8')
  const panel = page.getByTestId('dub-panel')
  await expect(panel).toBeVisible()
  await expect(page.getByTestId('dub-disclosure')).toContainText('AI dubbed')
  await page.getByTestId('dub-target').selectOption('hi')
  await expect(page.getByTestId('dub-route')).toContainText('built-in')
  await expect(page.getByTestId('dub-engine-kokoro')).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByTestId('dub-engine-kokoro')).toContainText('Apache-2.0')
  await page.getByTestId('dub-voice').selectOption('hm_omega')
  await page.getByTestId('dub-generate').click()
  await expect(page.getByTestId('dub-note')).toContainText(/Dubbed \d+ lines into हिन्दी/, { timeout: 60_000 })

  // Lines are listed and editable; captions now follow the dub.
  const lines = page.getByTestId('dub-lines').locator('li')
  expect(await lines.count()).toBeGreaterThan(1)
  await expect(page.getByTestId('dub-line-0')).toHaveValue(/^नमस्ते /)
  await expect(page.getByTestId('transcript')).toContainText('नमस्ते')
  await expect(page.getByTestId('preview-dub-label')).toHaveText('AI dubbed')
  await page.screenshot({ path: 'test-results/dub-panel.png' })

  // Preview: the voice moves into WebAudio (so it can be ducked); A = original hands it back.
  await page.getByTestId('play-toggle').click()
  await page.waitForTimeout(800)
  expect(await page.evaluate(() => document.querySelector('video')?.volume)).toBe(0)
  await page.getByTestId('dub-mix').getByRole('radio', { name: 'Original' }).click()
  await page.waitForTimeout(300)
  expect(await page.evaluate(() => document.querySelector('video')?.volume)).toBe(1)
  await page.getByTestId('dub-mix').getByRole('radio', { name: 'AI dub' }).click()
  await page.evaluate(() => document.querySelector('video')?.pause())

  // Edit a mistranslated line and re-voice it.
  await page.getByTestId('dub-line-0').fill('आप सभी का स्वागत है')
  await page.getByTestId('dub-revoice-0').click()
  await expect(page.getByTestId('dub-revoice-0')).toBeEnabled()
  await expect(page.getByTestId('transcript')).toContainText('स्वागत')

  // Mix controls.
  const orig = page.getByRole('slider', { name: 'Original voice under the dub' })
  await orig.fill('-60')
  await expect(page.getByTestId('dub-mix')).toContainText('Muted')

  // Off removes the label; remove + undo.
  // The switch input is visually hidden; its label is the click target (as in the Audio panel).
  await page.getByTestId('dub-mix').locator('label').first().click()
  await expect(page.getByTestId('dub-mix').getByRole('switch', { name: /Play the dub/ })).not.toBeChecked()
  await expect(page.getByTestId('preview-dub-label')).toHaveCount(0)
  await page.getByTestId('dub-remove').click()
  await expect(page.getByTestId('dub-mix')).toHaveCount(0)
  await page.keyboard.press('Control+z')
  await expect(page.getByTestId('dub-mix')).toBeVisible()

  expect(external).toEqual([])
  expect(errors).toEqual([])
})

test('Bengali needs the opt-in MMS voice: non-commercial licence notice must be accepted first', async ({ page }) => {
  const { errors } = watch(page)
  await openSample(page)
  await page.getByTestId('panel-dub').click()
  await page.getByTestId('dub-target').selectOption('bn')
  await expect(page.getByTestId('dub-engine-kokoro')).toHaveCount(0)
  await expect(page.getByTestId('dub-engine-mms')).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByTestId('dub-nc-notice')).toContainText('CC-BY-NC 4.0')
  await expect(page.getByTestId('dub-generate')).toBeDisabled()
  await page.getByTestId('dub-nc-accept').check()
  await expect(page.getByTestId('dub-generate')).toBeEnabled()
  await page.getByTestId('dub-generate').click()
  await expect(page.getByTestId('dub-note')).toContainText('বাংলা', { timeout: 60_000 })
  // System voices are preview-only and say so.
  await page.getByTestId('dub-engine-system').click()
  await expect(page.getByTestId('dub-system-note')).toBeVisible()
  expect(errors).toEqual([])
})

test('Dub panel on a phone, in Bengali, from the command palette', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => localStorage.setItem('oc:locale', 'bn'))
  await openSample(page)
  await page.getByTestId('sheet-tab-dub').click()
  const sheet = page.getByTestId('bottom-sheet')
  await expect(sheet.getByTestId('dub-panel')).toBeVisible()
  await expect(sheet).toContainText('ডাব তৈরি করুন')
  await expect(sheet.getByTestId('dub-disclosure')).toContainText('AI dubbed')
  // The tab bar still fits on a 390 px phone.
  const box = await page.getByTestId('sheet-tab-dub').boundingBox()
  expect(box!.x + box!.width).toBeLessThanOrEqual(390)
  await sheet.getByTestId('dub-generate').click()
  await expect(sheet.getByTestId('dub-note')).toBeVisible({ timeout: 60_000 })
  await page.screenshot({ path: 'test-results/dub-mobile-bn.png' })
})

test('command palette opens the Dub panel', async ({ page }) => {
  await openSample(page)
  await page.keyboard.press('Control+k')
  await page.getByTestId('palette-input').fill('dub')
  await page.getByRole('option', { name: /Dub this video/ }).click()
  await expect(page.getByTestId('dub-panel')).toBeVisible()
})
