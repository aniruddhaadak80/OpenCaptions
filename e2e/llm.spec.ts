import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { longClip } from './ai-media'
import { skipTour } from './helpers'

// The on-device LLM, without a model: everything here runs the rule-based fallback path, and
// model downloads are blocked (or held) so no test depends on Hugging Face being reachable.

const HF = /huggingface\.co|hf\.co/

test.beforeEach(({ page }) => skipTour(page))

/** Records model requests (page + its workers) and page errors / console errors. */
function watch(context: BrowserContext, page: Page) {
  const modelRequests: string[] = []
  const errors: string[] = []
  context.on('request', (r) => {
    if (HF.test(r.url())) modelRequests.push(r.url())
  })
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  return { modelRequests, errors }
}

async function openAi(page: Page, video = 'e2e/fixtures/tiny.mp4', srt = 'e2e/fixtures/tiny.srt') {
  await page.goto('./')
  await page.getByTestId('file-input').setInputFiles(video)
  await expect(page.getByTestId('preview-canvas')).toBeVisible()
  await page.getByTestId('import-captions').setInputFiles(srt)
  await expect(page.getByTestId('transcript')).not.toBeEmpty()
  // Desktop has side-panel tabs; phones open panels from the bottom sheet's tab bar.
  const desktopTab = page.getByTestId('panel-ai')
  if (await desktopTab.isVisible()) await desktopTab.click()
  else await page.getByTestId('sheet-tab-ai').click()
  await expect(page.getByTestId('ai-panel')).toBeVisible()
}

const llmSwitch = (page: Page) => page.getByTestId('llm-card').getByRole('switch')

test('LLM is opt-in: nothing downloads until Download; a blocked download shows an error and the app keeps working', async ({ page, context }) => {
  const { modelRequests, errors } = watch(context, page)
  await context.route(HF, (route) => route.abort('blockedbyclient'))
  await openAi(page)

  const card = page.getByTestId('llm-card')
  await expect(llmSwitch(page)).not.toBeChecked()
  await expect(card.getByTestId('llm-download')).toHaveCount(0)

  await llmSwitch(page).check({ force: true })
  await expect(card.getByTestId('llm-plan')).toContainText('Qwen2.5')
  await expect(card.getByTestId('llm-status')).toContainText('Not downloaded')
  const download = card.getByTestId('llm-download')
  await expect(download).toBeVisible()
  await expect(download).toContainText('MB')
  expect(modelRequests).toEqual([])

  // The opt-in survives a reload and still downloads nothing by itself.
  // The reload lands on the crash-restore banner (#40): reopen the project from it.
  await page.reload()
  await page.getByTestId('restore-open').click()
  await page.getByTestId('panel-ai').click()
  await expect(llmSwitch(page)).toBeChecked()
  await expect(page.getByTestId('llm-download')).toBeVisible()
  expect(modelRequests).toEqual([])

  await page.getByTestId('llm-download').click()
  await expect(page.getByTestId('llm-error')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('llm-download')).toBeVisible()
  expect(modelRequests.length).toBeGreaterThan(0)

  // Every AI tool still works on the rule-based path.
  await page.getByTestId('ai-emphasis').click()
  await expect(page.getByTestId('ai-note')).toContainText('Emphasised')

  // The failed fetches are expected console noise; anything else is a bug.
  expect(errors.filter((e) => !/huggingface|hf\.co|Failed to load resource|ERR_BLOCKED|fetch/i.test(e))).toEqual([])
})

test('LLM download can be cancelled', async ({ page, context }) => {
  const { errors } = watch(context, page)
  let release!: () => void
  const held = new Promise<void>((r) => (release = r))
  // Hold every model request open, so the download stays in progress until cancelled.
  await context.route(HF, async (route) => {
    await held
    await route.abort('blockedbyclient').catch(() => undefined)
  })
  await openAi(page)
  await llmSwitch(page).check({ force: true })
  await page.getByTestId('llm-download').click()
  await expect(page.getByTestId('llm-downloading')).toBeVisible()
  await expect(page.getByRole('progressbar', { name: 'Model download progress' })).toBeVisible()
  await page.getByTestId('llm-cancel').click()
  await expect(page.getByTestId('llm-downloading')).toHaveCount(0)
  await expect(page.getByTestId('llm-download')).toBeVisible()
  await expect(page.getByTestId('llm-error')).toHaveCount(0)
  release()
  expect(errors.filter((e) => !/huggingface|hf\.co|Failed to load resource|ERR_BLOCKED|fetch/i.test(e))).toEqual([])
})

test('Fix this caption uses the rules without a model and applies as one undo step', async ({ page, context }) => {
  const { modelRequests, errors } = watch(context, page)
  await openAi(page)
  await page.getByTestId('llm-fix-run').click()
  const preview = page.getByTestId('llm-fix-preview')
  await expect(preview).toBeVisible()
  await expect(preview.getByTestId('llm-source')).toHaveAttribute('data-source', 'rules')
  await expect(preview.getByTestId('llm-source')).toHaveText(/rules/i)
  const before = (await page.getByTestId('llm-fix-before').innerText()).trim()
  const after = (await page.getByTestId('llm-fix-after').innerText()).trim()
  expect(after).not.toBe(before)
  expect(after).toMatch(/\.$/)
  await page.getByTestId('llm-fix-apply').click()
  await expect(page.getByTestId('ai-note')).toContainText('Caption fixed')
  await expect(preview).toHaveCount(0)
  await expect(page.getByTestId('transcript')).toContainText(after.split(' ').at(-1)!)

  expect(modelRequests).toEqual([])
  expect(errors).toEqual([])
})

test('Chapters show a Rules badge without the model and make no model requests', async ({ page, context }) => {
  const { modelRequests, errors } = watch(context, page)
  const { video, srt } = longClip()
  await openAi(page, video, srt)
  await page.getByTestId('chapters-generate').click()
  const list = page.getByTestId('chapters-list')
  await expect(list).toBeVisible()
  expect(await list.getByTestId('chapter').count()).toBeGreaterThanOrEqual(2)
  await expect(page.getByTestId('chapters-section').getByTestId('llm-source')).toHaveAttribute('data-source', 'rules')

  expect(modelRequests).toEqual([])
  expect(errors).toEqual([])
})

test('LLM card is usable on a phone', async ({ page, context }) => {
  const { errors } = watch(context, page)
  await page.setViewportSize({ width: 390, height: 844 })
  await context.route(HF, (route) => route.abort('blockedbyclient'))
  await openAi(page)
  await llmSwitch(page).check({ force: true })
  const download = page.getByTestId('llm-download')
  await download.scrollIntoViewIfNeeded()
  await expect(download).toBeInViewport()
  const box = await page.getByTestId('llm-card').boundingBox()
  expect(box!.width).toBeLessThanOrEqual(390)
  expect(errors).toEqual([])
})
