import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { ROUTES, SITE_URL } from '../src/seo/routes'
import { SITE_ROUTES } from '../src/seo/site/routes'
import { skipTour } from './helpers'

/**
 * Company pages (compare hub, vs pages, changelog, roadmap, privacy, about) and the landing
 * additions (before/after demo, use cases, GitHub star band, offline badge, FAQ) and the editor
 * tour. Runs against the production build like seo.spec.ts.
 */
test.setTimeout(240_000)

function watchErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`)
  })
  return errors
}

async function serious(page: Page) {
  const res = await new AxeBuilder({ page }).analyze()
  return res.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`)
}

test.describe('company pages', () => {
  test.beforeEach(({ page }) => skipTour(page))

  for (const r of SITE_ROUTES) {
    test(`${r.path}: 200, canonical, hreflang, OG, no console errors, axe clean, no overflow at 390px`, async ({ page, request }) => {
      const res = await request.get(`./${r.path}`)
      expect(res.status()).toBe(200)
      const html = await res.text()
      expect(html).toContain(`<link rel="canonical" href="${SITE_URL}${r.path}" />`)
      expect(html).toContain(`<meta property="og:image" content="${SITE_URL}og/${r.ogImage}" />`)
      const alts = ROUTES.filter((x) => x.group === r.group)
      if (alts.length > 1) for (const a of alts) expect(html).toContain(`hreflang="${a.locale}" href="${SITE_URL}${a.path}"`)
      expect((await request.get(`og/${r.ogImage}`)).status()).toBe(200)

      const errors = watchErrors(page)
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto(`./${r.path}`)
      await expect(page.getByTestId('site-page')).toBeVisible()
      await page.waitForLoadState('networkidle')
      await expect(page).toHaveTitle(r.title)
      await expect(page.locator('h1')).toHaveCount(1)
      expect(await page.locator('html').getAttribute('lang')).toBe(r.locale)
      expect(await serious(page)).toEqual([])

      await page.setViewportSize({ width: 390, height: 844 })
      await page.waitForTimeout(150)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
      expect(errors).toEqual([])
    })
  }

  test('vs pages show a dated, sourced comparison table and link back to the hub', async ({ page }) => {
    for (const path of ['vs/submagic/', 'vs/opusclip/', 'vs/capcut/', 'vs/veed/']) {
      await page.goto(`./${path}`)
      const table = page.getByTestId('vs-table')
      await expect(table).toBeVisible()
      await expect(table).toContainText('as of Dec 2026')
      await expect(table.locator('tbody tr')).not.toHaveCount(0)
      const sources = page.getByTestId('site-sources').locator('a')
      expect(await sources.count()).toBeGreaterThan(0)
      for (const href of await sources.evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href))) expect(href).toMatch(/^https:\/\//)
      await expect(page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Compare caption tools' })).toBeVisible()
    }
  })

  test('compare hub links to every vs page and switches language', async ({ page }) => {
    await page.goto('./compare/')
    const cards = page.getByTestId('hub-cards').locator('a')
    await expect(cards).toHaveCount(4)
    await expect(page.getByTestId('hub-table')).toContainText('$0')
    await page.getByTestId('site-translation').filter({ hasText: 'বাংলা' }).click()
    await expect(page).toHaveURL(/\/bn\/compare\/$/)
    await expect(page.locator('h1')).toContainText('OpenCaptions বনাম')
  })

  test('changelog and roadmap render the Markdown files with working anchors', async ({ page }) => {
    await page.goto('./changelog/')
    const md = page.getByTestId('markdown')
    await expect(md.locator('h2').first()).toBeVisible()
    await expect(md).toContainText('Unreleased')
    await page.goto('./roadmap/')
    await expect(page.locator('#how-items-are-ranked')).toHaveCount(1)
    await expect(page.getByTestId('markdown').locator('table')).toBeVisible()
    // Links to the changelog stay on the site.
    await expect(page.getByTestId('markdown').locator('a[href$="/changelog/"]').first()).toBeAttached()
  })

  test('footer links to the new pages from the landing', async ({ page }) => {
    await page.goto('./')
    const footer = page.locator('footer')
    for (const name of ['Compare tools', 'About', 'Changelog', 'Roadmap', 'Privacy']) await expect(footer.getByRole('link', { name, exact: true })).toBeVisible()
  })
})

test.describe('landing additions', () => {
  test.beforeEach(({ page }) => skipTour(page))

  test('before/after demo, use cases, star band, offline badge and the new FAQ answers', async ({ page }) => {
    const errors = watchErrors(page)
    await page.goto('./')
    await expect(page.getByTestId('dropzone')).toBeVisible()
    await expect(page.getByTestId('offline-badge')).toContainText('Works offline')

    const slider = page.getByTestId('before-after-slider')
    await slider.scrollIntoViewIfNeeded()
    await expect(slider).toHaveValue('50')
    await slider.focus()
    await page.keyboard.press('ArrowRight')
    await expect(slider).toHaveValue('51')
    await page.getByTestId('before-after').getByRole('button', { name: 'After', exact: true }).click()
    await expect(slider).toHaveValue('0')
    await expect(slider).toHaveAttribute('aria-valuetext', '100% showing the result')

    await expect(page.getByTestId('use-cases').locator('a')).toHaveCount(6)
    await expect(page.getByTestId('star-github')).toHaveAttribute('href', 'https://github.com/aniruddhaadak80/OpenCaptions')
    await expect(page.getByTestId('faq').locator('details')).toHaveCount(9)
    expect(errors).toEqual([])
  })

  test('landing FAQ is in the FAQPage JSON-LD', async ({ request }) => {
    const html = await (await request.get('./')).text()
    expect(html).toContain('FAQPage')
    expect(html).toContain('How can it be free forever?')
  })

  test('landing is axe clean and has no horizontal scroll at 390px', async ({ page }) => {
    // Scroll-driven reveals fade sections in as they enter the viewport; axe would measure a
    // half-faded button's contrast. Reduced motion shows every section as is.
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('./')
    await expect(page.getByTestId('dropzone')).toBeVisible()
    await page.getByTestId('star-cta').scrollIntoViewIfNeeded()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
    expect(await serious(page)).toEqual([])
  })
})

test.describe('editor tour', () => {
  test('is skippable, remembers dismissal, goes back, and can be replayed from the palette', async ({ page }) => {
    await page.goto('./')
    await page.getByTestId('open-sample').click()
    const tour = page.getByTestId('onboarding')
    await expect(tour).toBeVisible()
    await expect(page.getByTestId('onboarding-next')).toBeFocused()
    await page.getByTestId('onboarding-next').click()
    await expect(tour).toContainText('Step 2 of 3')
    await page.getByTestId('onboarding-back').click()
    await expect(tour).toContainText('Step 1 of 3')
    await tour.getByRole('button', { name: 'Skip' }).last().click()
    await expect(tour).toBeHidden()
    expect(await page.evaluate(() => localStorage.getItem('oc:tour'))).toBe('done')

    await page.getByRole('button', { name: 'Home' }).click()
    await page.getByTestId('open-sample').click()
    await expect(page.getByTestId('play-toggle')).toBeVisible()
    await page.waitForTimeout(1200)
    await expect(tour).toBeHidden()

    await page.keyboard.press('Control+k')
    await page.keyboard.type('editor tour')
    await page.keyboard.press('Enter')
    await expect(tour).toBeVisible()
    await expect(tour).toContainText('Step 1 of 3')
  })
})
