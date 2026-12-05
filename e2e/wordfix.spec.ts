import AxeBuilder from '@axe-core/playwright'
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { skipTour } from './helpers'

/**
 * AI word fix (Text edit → Fix word with AI voice). No test downloads the real voice model:
 * the fallback path runs with model downloads blocked, and the full flow uses the synthetic test
 * voice (window.__OC_FAKE_TTS__, shared with dubbing).
 */

const HF = /huggingface\.co|hf\.co/

test.beforeEach(({ page }) => skipTour(page))

function watch(context: BrowserContext, page: Page) {
  const modelRequests: string[] = []
  const errors: string[] = []
  context.on('request', (r) => {
    if (HF.test(r.url())) modelRequests.push(r.url())
  })
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    // A blocked model download is expected to log a failed request.
    // Inline-script CSP violations on the production build are a known main issue (#56), not word fix.
    if (m.type() === 'error' && !/ERR_BLOCKED_BY_CLIENT|Failed to load resource|^Executing inline script violates the following Content Security Policy/.test(m.text())) errors.push(m.text())
  })
  return { modelRequests, errors }
}

async function openTextEdit(page: Page) {
  await page.goto('./')
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('transcript')).toContainText('Americans')
  await page.getByTestId('transcript-mode-text').click()
  await expect(page.getByTestId('te-body')).toBeVisible()
}

const word = (page: Page, text: string) => page.locator(`[data-te-word="${text}"]`).first()

async function openFix(page: Page, text: string) {
  await word(page, text).click()
  await page.getByTestId('te-wordfix').click()
  const dialog = page.getByTestId('wordfix-dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByTestId('wordfix-original')).toHaveText(text)
  return dialog
}

test('fallback: nothing downloads by itself; a blocked model download offers Bleep and Cut', async ({ page, context }) => {
  const { modelRequests, errors } = watch(context, page)
  await context.route(HF, (route) => route.abort('blockedbyclient'))
  await openTextEdit(page)

  const dialog = await openFix(page, 'fellow')
  await expect(dialog.getByTestId('wordfix-status')).toContainText('Not downloaded')
  await expect(dialog.getByTestId('wordfix-download')).toContainText('GB')
  await expect(dialog.getByTestId('wordfix-generate')).toBeDisabled()
  await expect(dialog.getByTestId('wordfix-fallback')).toContainText('isn’t available')
  expect(modelRequests).toEqual([])

  // Accessibility of the dialog (labels, contrast).
  const a11y = await new AxeBuilder({ page }).include('[data-testid="wordfix-dialog"]').analyze()
  expect(a11y.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([])

  // Pressing Download is the only thing that fetches; blocked here, so it fails gracefully.
  await dialog.getByTestId('wordfix-download').click()
  await expect(dialog.getByTestId('wordfix-model-error')).toBeVisible({ timeout: 60_000 })
  expect(modelRequests.length).toBeGreaterThan(0)
  expect(modelRequests.every((u) => new URL(u).hostname.endsWith('huggingface.co') || new URL(u).hostname.endsWith('hf.co'))).toBe(true)
  await expect(dialog.getByTestId('wordfix-generate')).toBeDisabled()

  // Bleep: the retyped word shows in the transcript, marked as bleeped (not as an AI voice).
  await dialog.getByTestId('wordfix-text').fill('friendly')
  await dialog.getByTestId('wordfix-beep').click()
  await expect(dialog).toBeHidden()
  await expect(word(page, 'friendly')).toHaveAttribute('data-fixed', 'beep')
  await expect(word(page, 'fellow')).toHaveCount(0)

  // One undo step restores the original word.
  await page.getByTestId('te-body').focus()
  await page.keyboard.press('ControlOrMeta+z')
  await expect(word(page, 'fellow')).toBeVisible()
  await expect(word(page, 'fellow')).not.toHaveAttribute('data-fixed', /.+/)

  // Cut: the normal Text edit cut.
  const again = await openFix(page, 'fellow')
  await again.getByTestId('wordfix-cut').click()
  await expect(again).toBeHidden()
  await expect(word(page, 'fellow')).toHaveAttribute('data-state', 'cut')
  expect(errors).toEqual([])
})

test('AI voice fix with the test voice: consent required, preview, apply, labelled', async ({ page, context }) => {
  const { modelRequests, errors } = watch(context, page)
  await context.route(HF, (route) => route.abort('blockedbyclient'))
  await page.addInitScript(() => {
    ;(window as unknown as { __OC_FAKE_TTS__: boolean }).__OC_FAKE_TTS__ = true
  })
  await openTextEdit(page)

  const dialog = await openFix(page, 'fellow')
  await dialog.getByTestId('wordfix-download').click()
  await expect(dialog.getByTestId('wordfix-status')).toContainText('Ready')
  await dialog.getByTestId('wordfix-text').fill('dear fellow')

  // Generate stays disabled until the own-voice consent is given.
  await expect(dialog.getByTestId('wordfix-generate')).toBeDisabled()
  await dialog.getByTestId('wordfix-consent').check()
  await expect(dialog.getByTestId('wordfix-generate')).toBeEnabled()
  await dialog.getByTestId('wordfix-generate').click()
  await expect(dialog.getByTestId('wordfix-apply')).toBeVisible({ timeout: 60_000 })
  await expect(dialog.getByTestId('wordfix-play')).toBeVisible()
  await dialog.getByTestId('wordfix-apply').click()
  await expect(dialog).toBeHidden()

  // The retyped words replace the original, timed in order, and carry the AI mark.
  await expect(word(page, 'dear')).toHaveAttribute('data-fixed', 'voice')
  await expect(word(page, 'fellow')).toHaveAttribute('data-fixed', 'voice')
  // Each fixed word carries a visible "AI" mark, so the text reads "dearAI fellowAI".
  await expect(page.getByTestId('te-body')).toContainText(/my dear(?:AI)?\s*fellow(?:AI)?\s*Americans/)
  await expect(word(page, 'dear')).toHaveAttribute('title', /AI voice fix/)

  // The export dialog records the AI voice for Content Credentials automatically.
  await page.getByTestId('open-export').click()
  const aiVoice = page.getByRole('checkbox', { name: /AI voice or dub/ })
  if (await aiVoice.count()) await expect(aiVoice).toBeChecked()
  await page.keyboard.press('Escape')

  // The preview plays without errors through the fixed span.
  await word(page, 'dear').click()
  // Play through the app's own control (a bare video.play() can stay pending forever when the
  // first <video> on the page has no source yet), then pause the preview video.
  await page.getByTestId('play-toggle').click()
  await page.waitForTimeout(1200)
  await page.evaluate(() => document.querySelector<HTMLVideoElement>('video[src]')?.pause())

  expect(modelRequests).toEqual([])
  expect(errors).toEqual([])
})

test('Bengali UI: the dialog is translated', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('oc:locale', 'bn'))
  await page.goto('./')
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('transcript')).toContainText('Americans')
  await page.getByTestId('transcript-mode-text').click()
  await word(page, 'fellow').click()
  await page.getByTestId('te-wordfix').click()
  const dialog = page.getByTestId('wordfix-dialog')
  await expect(dialog).toContainText('সংশোধিত শব্দ')
  await expect(dialog.getByTestId('wordfix-cut')).toContainText('কাটুন')
})
