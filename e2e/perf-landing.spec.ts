import { expect, test } from '@playwright/test'
import { skipTour } from './helpers'

/**
 * Mobile landing speed (#22): prerendered pages hydrate the static markup (no client re-render,
 * no mismatch), the editor chunk is not downloaded until the visitor interacts, and the Latin
 * interface fonts are preloaded.
 */
const PAGES = ['./', './bn/', './free-submagic-alternative/']

for (const path of PAGES) {
  test(`${path} hydrates the prerendered HTML without a mismatch or the editor chunk`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    const scripts: string[] = []
    page.on('request', (r) => {
      if (r.resourceType() === 'script') scripts.push(r.url())
    })
    await page.addInitScript(() => {
      // Tag the server-rendered <h1> as soon as it is parsed; hydration must keep that node.
      new MutationObserver((_, obs) => {
        const h1 = document.querySelector('#root h1')
        if (h1) {
          ;(h1 as HTMLElement).dataset.ssr = '1'
          obs.disconnect()
        }
      }).observe(document, { childList: true, subtree: true })
    })
    await page.goto(path)
    await page.waitForLoadState('networkidle')
    // React has mounted (hydrated) the page.
    await expect(page.locator('html')).toHaveAttribute('data-oc-ready', '1')
    await expect(page.locator('#root h1')).toHaveAttribute('data-ssr', '1')
    expect(await page.evaluate(() => (window as { __ocHydrateErrors?: number }).__ocHydrateErrors ?? 0)).toBe(0)
    expect(scripts.filter((u) => /\/Editor-[\w-]+\.js$/.test(u))).toEqual([])
    const preloads = await page.locator('link[rel="preload"][as="font"]').evaluateAll((ls) => ls.map((l) => l.getAttribute('href') ?? ''))
    expect(preloads.some((h) => /geist-latin-wght/.test(h))).toBe(true)
    expect(errors).toEqual([])
  })
}

test('opening the sample loads the editor chunk on demand', async ({ page }) => {
  await skipTour(page)
  await page.goto('./')
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('preview-canvas')).toBeVisible({ timeout: 60_000 })
  await expect(page.getByTestId('transcript')).toBeVisible()
})
