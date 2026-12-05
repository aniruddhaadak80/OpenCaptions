import { expect, test, type Page } from '@playwright/test'
import { skipTour } from './helpers'

/**
 * Mobile landing speed (#22). The prerendered landing is hydrated, not rebuilt: its lazy sections
 * are Suspense boundaries in the static HTML that hydrate one at a time, the editor and app chrome
 * stay out of the first load, Bengali / Hindi dictionaries load only where they are needed, and
 * phones skip the costliest decorations.
 */

function watch(page: Page) {
  const errors: string[] = []
  const scripts: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('request', (r) => {
    if (r.resourceType() === 'script') scripts.push(r.url())
  })
  return { errors, scripts }
}

async function tagServerH1(page: Page) {
  await page.addInitScript(() => {
    // Tag the server-rendered <h1> as soon as it is parsed; hydration must keep that very node.
    new MutationObserver((_, obs) => {
      const h1 = document.querySelector('#root h1')
      if (h1) {
        ;(h1 as HTMLElement).dataset.ssr = '1'
        obs.disconnect()
      }
    }).observe(document, { childList: true, subtree: true })
  })
}

const chunk = (scripts: string[], name: string) => scripts.filter((u) => new RegExp(`/${name}-[\\w-]+\\.js$`).test(u))

test('the prerendered landing carries every section inside Suspense boundaries, with no inline script', async ({ request }) => {
  const html = await (await request.get('./')).text()
  const root = html.slice(html.indexOf('<div id="root"'), html.lastIndexOf('</body>'))
  // Completed Suspense boundaries (React's <!--$--> … <!--/$--> markers) around the lazy sections.
  expect((root.match(/<!--\$-->/g) ?? []).length).toBeGreaterThanOrEqual(10)
  for (const id of ['features', 'styles', 'languages', 'compare', 'agents', 'faq']) expect(root, id).toContain(`id="${id}"`)
  expect(root).toContain('<footer')
  // Nothing React-streaming related ($RC scripts, templates) may leak into the static page: the
  // CSP only allows the hashed theme script in <head>.
  expect(root).not.toMatch(/<script(?![^>]*application\/ld\+json)/)
  expect(root).not.toContain('<template')
})

for (const path of ['./', './bn/', './hi/', './free-submagic-alternative/']) {
  test(`${path} hydrates the static markup without a mismatch, the editor or the wrong dictionary`, async ({ page }) => {
    const { errors, scripts } = watch(page)
    await tagServerH1(page)
    await page.goto(path)
    await expect(page.locator('html')).toHaveAttribute('data-oc-ready', '1')
    await page.waitForLoadState('networkidle')
    await expect(page.locator('#root h1')).toHaveAttribute('data-ssr', '1')
    expect(await page.evaluate(() => (window as { __ocHydrateErrors?: number }).__ocHydrateErrors ?? 0)).toBe(0)
    expect(chunk(scripts, 'Editor')).toEqual([])
    const lang = path.replace(/\W/g, '')
    // The Latin interface fonts are preloaded on every page.
    const preloads = await page.locator('link[rel="preload"][as="font"]').evaluateAll((ls) => ls.map((l) => l.getAttribute('href') ?? ''))
    expect(preloads.some((h) => /geist-latin-wght/.test(h))).toBe(true)
    for (const other of ['bn', 'hi']) {
      if (other === lang) expect(chunk(scripts, other).length, `${other} dictionary`).toBeGreaterThan(0)
      else expect(chunk(scripts, other), `${other} dictionary`).toEqual([])
    }
    expect(errors).toEqual([])
  })
}

test('sections below the fold stay interactive after hydration', async ({ page }) => {
  const { errors } = watch(page)
  await page.goto('./')
  await expect(page.locator('html')).toHaveAttribute('data-oc-ready', '1')
  const faq = page.locator('#faq details').first()
  await faq.scrollIntoViewIfNeeded()
  await faq.locator('summary').click()
  await expect(faq).toHaveAttribute('open', '')
  // The style filter re-renders the gallery (React owns the hydrated section).
  await page.locator('#styles').scrollIntoViewIfNeeded()
  const before = await page.locator('#styles figure').count()
  await page.getByTestId('styles-filter').getByRole('radio').nth(1).click()
  await expect.poll(() => page.locator('#styles figure').count()).toBeLessThan(before)
  // Scrolling re-renders the landing header; sections that have not hydrated yet must keep their
  // server markup (no client-render fallback) and hydrate as they come into view.
  await page.locator('footer').scrollIntoViewIfNeeded()
  await expect(page.getByTestId('star-github')).toBeAttached()
  await expect(page.locator('footer a').first()).toBeVisible()
  expect(await page.evaluate(() => (window as { __ocHydrateErrors?: number }).__ocHydrateErrors ?? 0)).toBe(0)
  expect(errors).toEqual([])
})

test('sections far below the fold are not hydrated (or downloaded) until they come near', async ({ page }) => {
  const { scripts } = watch(page)
  await page.goto('./')
  await expect(page.locator('html')).toHaveAttribute('data-oc-ready', '1')
  await page.waitForLoadState('networkidle')
  // Still on screen as static HTML…
  await expect(page.locator('#faq')).toBeAttached()
  // …but its chunk only loads once the visitor scrolls there.
  expect(chunk(scripts, 'Faq')).toEqual([])
  await page.locator('#faq').scrollIntoViewIfNeeded()
  await expect.poll(() => chunk(scripts, 'Faq').length).toBeGreaterThan(0)
})

test.describe('phones', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  test('skip the SVG grain and the lower blurred glows', async ({ page }) => {
    await page.goto('./')
    await expect(page.locator('html')).toHaveAttribute('data-oc-ready', '1')
    for (const sel of ['.oc-grain', '.oc-glow-desk']) {
      const shown = await page.locator(sel).evaluateAll((els) => els.filter((e) => getComputedStyle(e).display !== 'none').length)
      expect(shown, sel).toBe(0)
    }
  })
})

test('desktop keeps the full backdrop', async ({ page }) => {
  await page.goto('./')
  await expect(page.locator('.oc-grain').first()).toBeAttached()
  expect(await page.locator('.oc-grain').first().evaluate((e) => getComputedStyle(e).display)).not.toBe('none')
})

test('opening the sample loads the editor chunk on demand', async ({ page }) => {
  await skipTour(page)
  await page.goto('./')
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('preview-canvas')).toBeVisible({ timeout: 60_000 })
  await expect(page.getByTestId('transcript')).toBeVisible()
})
