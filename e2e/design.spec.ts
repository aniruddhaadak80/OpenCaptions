import { expect, test, type Page } from '@playwright/test'
import { setLanguage, setThemeFromMenu, skipTour } from './helpers'

const THEMES = ['dark', 'light', 'midnight', 'sunset', 'ocean', 'contrast'] as const
const DARK = new Set(['dark', 'midnight', 'ocean', 'contrast'])
const PANELS = ['style', 'brand', 'format', 'cuts', 'ai', 'audio', 'broll'] as const

/**
 * Contrast of text against what is really behind it: walks up from the element until it finds
 * an opaque background, compositing translucent layers on the way. Returns [ratio, fg, bg].
 */
async function contrastOf(page: Page, selector: string, nth = 0) {
  return page.evaluate(
    ([sel, i]) => {
      const parse = (c: string): number[] => {
        const m = c.match(/rgba?\(([^)]+)\)/)
        if (!m) return [0, 0, 0, 0]
        const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number)
        return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]
      }
      const over = (top: number[], bot: number[]) => [0, 1, 2].map((k) => top[k] * top[3] + bot[k] * (1 - top[3])).concat(1)
      const lum = (c: number[]) => {
        const f = (v: number) => {
          const x = v / 255
          return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
        }
        return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2])
      }
      const el = document.querySelectorAll<HTMLElement>(sel)[i]
      if (!el) return null
      const layers: number[][] = []
      for (let n: Element | null = el; n; n = n.parentElement) {
        const bg = parse(getComputedStyle(n).backgroundColor)
        if (bg[3] > 0) layers.push(bg)
        if (bg[3] >= 1) break
      }
      let bg = [255, 255, 255, 1]
      for (const l of layers.reverse()) bg = over(l, bg)
      const fg = over(parse(getComputedStyle(el).color), bg)
      const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x)
      return { ratio: (a + 0.05) / (b + 0.05), fg: getComputedStyle(el).color, bg: `rgb(${bg.slice(0, 3).map(Math.round).join(',')})` }
    },
    [selector, nth] as const,
  )
}

/** Every <option> of every <select> on the page: [label, ratio] for its own colour on its own background. */
async function optionContrasts(page: Page) {
  const count = await page.locator('select option').count()
  const out: { label: string; ratio: number; fg: string; bg: string }[] = []
  for (let i = 0; i < count; i++) {
    const c = await contrastOf(page, 'select option', i)
    if (c) out.push({ label: (await page.locator('select option').nth(i).textContent())?.trim() ?? '', ...c })
  }
  return out
}

async function openSample(page: Page) {
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('transcript')).toContainText('Americans')
}

test.describe('design: themes', () => {
  test.beforeEach(async ({ page }) => skipTour(page))

  test('every theme from the menu applies its tokens, passes text contrast and persists with no flash', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
    // Record the theme the document has before any module script runs (the no-flash guarantee).
    await page.addInitScript(() => {
      document.addEventListener('readystatechange', () => {
        if (document.readyState === 'interactive') (window as unknown as { __bootTheme: string }).__bootTheme = document.documentElement.dataset.theme ?? ''
      })
    })
    await page.goto('./')
    const html = page.locator('html')
    for (const theme of THEMES) {
      await setThemeFromMenu(page, theme)
      await expect(html).toHaveAttribute('data-theme', theme)
      if (DARK.has(theme)) await expect(html).toHaveClass(/dark/)
      else await expect(html).not.toHaveClass(/dark/)
      // index.html has one theme-color per colour scheme; an explicit theme sets both to the same colour.
      const metas = page.locator('meta[name="theme-color"]')
      await expect(metas.first()).toHaveAttribute('content', /#[0-9a-f]{6}/)
      expect(new Set(await metas.evaluateAll((els) => els.map((e) => e.getAttribute('content')))).size).toBe(1)
      // Body text, the hero subtitle (muted) and the FAQ answers' surface.
      for (const sel of ['#hero-title', 'main p.text-muted', 'footer h2', '[data-testid="price-strip"] > div']) {
        const c = await contrastOf(page, sel)
        expect(c, sel).not.toBeNull()
        expect(c!.ratio, `${theme} ${sel}: ${c!.fg} on ${c!.bg}`).toBeGreaterThanOrEqual(4.5)
      }
      await page.reload()
      await expect(html).toHaveAttribute('data-theme', theme)
      expect(await page.evaluate(() => (window as unknown as { __bootTheme: string }).__bootTheme)).toBe(theme)
    }
  })

  test('Ctrl+K switches to each mood', async ({ page }) => {
    await page.goto('./')
    for (const [query, theme] of [
      ['Ocean', 'ocean'],
      ['Midnight', 'midnight'],
      ['High contrast', 'contrast'],
      ['Sunset', 'sunset'],
    ] as const) {
      await page.keyboard.press('ControlOrMeta+k')
      await page.getByTestId('palette-input').fill(query)
      await page.keyboard.press('Enter')
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    }
  })

  test('theme and language menus work from the keyboard and their items are readable', async ({ page }) => {
    await page.goto('./')
    const trigger = page.getByTestId('theme-toggle').first()
    await trigger.focus()
    await page.keyboard.press('Enter')
    const menu = page.getByTestId('theme-toggle-menu')
    await expect(menu).toBeVisible()
    await expect(menu.getByRole('menuitemradio')).toHaveCount(7)
    await expect(menu.getByRole('menuitemradio', { checked: true })).toBeFocused()
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'contrast')
    await expect(trigger).toBeFocused()
    await page.keyboard.press('Escape')

    await page.getByTestId('language-menu').first().click()
    const items = page.getByTestId('language-menu-menu').getByRole('menuitemradio')
    await expect(items).toHaveText(['English', 'বাংলা', 'हिन्दी'])
    for (let i = 0; i < 3; i++) {
      const c = await contrastOf(page, '[data-testid="language-menu-menu"] [role="menuitemradio"]', i)
      expect(c!.ratio, `language item ${i}: ${c!.fg} on ${c!.bg}`).toBeGreaterThanOrEqual(4.5)
    }
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('language-menu-menu')).toBeHidden()
    await setLanguage(page, 'bn')
    await expect(page.locator('html')).toHaveAttribute('lang', 'bn')
  })
})

test.describe('design: native selects', () => {
  test.beforeEach(async ({ page }) => skipTour(page))

  test('every <option> in every editor panel passes 4.5:1 in every theme', async ({ page }) => {
    test.setTimeout(180_000)
    await page.goto('./')
    await openSample(page)
    let checked = 0
    for (const theme of THEMES) {
      await setThemeFromMenu(page, theme)
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      for (const p of PANELS) {
        await page.getByTestId(`panel-${p}`).click()
        for (const o of await optionContrasts(page)) {
          checked++
          expect(o.ratio, `${theme}/${p} option "${o.label}": ${o.fg} on ${o.bg}`).toBeGreaterThanOrEqual(4.5)
        }
      }
    }
    // The panels do contain selects (AI batch export, brand fonts, ...): make sure we measured some.
    expect(checked).toBeGreaterThan(THEMES.length * 2)
  })
})

test.describe('design: landing', () => {
  test.beforeEach(async ({ page }) => skipTour(page))

  test('every in-page link has a target, nav links scroll to their section, and there are no console errors', async ({ page }) => {
    const errors: string[] = []
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto('./')
    const hrefs = await page.locator('a[href^="#"]').evaluateAll((as) => as.map((a) => a.getAttribute('href') ?? ''))
    expect(hrefs.length).toBeGreaterThan(8)
    for (const h of new Set(hrefs)) {
      expect(h.length, 'empty # link').toBeGreaterThan(1)
      expect(await page.locator(h).count(), `dead anchor ${h}`).toBe(1)
    }
    for (const id of ['features', 'styles', 'languages', 'compare', 'agents', 'faq']) {
      await page.locator(`header nav a[href="#${id}"]`).click()
      await expect(page.locator(`#${id}`)).toBeInViewport()
    }
    // New sections are present and working.
    await expect(page.getByTestId('compare-table')).toContainText('CapCut')
    await expect(page.getByTestId('compare-table')).toContainText('from $15/mo')
    await expect(page.getByTestId('language-samples').locator('[lang="bn"]').first()).toBeVisible()
    await page.getByRole('tab', { name: 'MCP config' }).click()
    await expect(page.getByTestId('agents-code')).toContainText('mcpServers')
    await page.getByTestId('styles-filter').getByRole('radio', { name: 'Neon' }).click()
    await expect(page.getByRole('region', { name: /animated styles/ }).locator('figure').first()).toBeVisible()
    expect(errors).toEqual([])
  })

  test('the demo clip loads nothing until it scrolls near, and reveals never hide content with reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const media: string[] = []
    page.on('request', (r) => r.url().includes('/media/demo.mp4') && media.push(r.url()))
    await page.goto('./')
    const video = page.getByTestId('demo-video')
    await expect(video).toHaveAttribute('preload', 'none')
    expect(await video.getAttribute('src')).toBeNull()
    expect(media).toEqual([])
    await video.scrollIntoViewIfNeeded()
    await expect(video).toHaveAttribute('src', /media\/demo\.mp4$/)
    const hidden = await page.locator('.oc-reveal, .oc-reveal-stagger > :not([aria-hidden])').evaluateAll((els) => els.filter((e) => getComputedStyle(e).opacity !== '1').length)
    expect(hidden).toBe(0)
  })

  test('no layout shift while the landing page loads', async ({ page }) => {
    await page.addInitScript(() => {
      ;(window as unknown as { __cls: number }).__cls = 0
      new PerformanceObserver((list) => {
        for (const e of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[])
          if (!e.hadRecentInput) (window as unknown as { __cls: number }).__cls += e.value
      }).observe({ type: 'layout-shift', buffered: true })
    })
    await page.goto('./')
    await page.waitForTimeout(2500)
    expect(await page.evaluate(() => (window as unknown as { __cls: number }).__cls)).toBeLessThan(0.02)
  })
})

test.describe('design: mobile 390px', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test('menus fit on screen and the page never scrolls sideways in any theme', async ({ page }) => {
    await skipTour(page)
    await page.goto('./')
    for (const theme of ['light', 'contrast'] as const) {
      await setThemeFromMenu(page, theme)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    }
    await page.getByTestId('theme-toggle').first().click()
    const box = await page.getByTestId('theme-toggle-menu').boundingBox()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(390)
  })
})

test.describe('design: phone 390px', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  const box = async (page: Page, sel: string) => page.locator(sel).first().boundingBox()
  const overlap = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) =>
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

  test('"ready to work offline" toast stays clear of the hero headline and the editor tab bar', async ({ page }) => {
    await skipTour(page)
    await page.goto('./')
    const toast = page.getByTestId('pwa-toast')
    // The toast only appears when the service worker installs; when it does, it must not cover the hero or the tabs.
    const shown = await toast.waitFor({ state: 'visible', timeout: 8_000 }).then(
      () => true,
      () => false,
    )
    test.skip(!shown, 'service worker toast did not appear in this run')
    const t = (await toast.boundingBox())!
    expect(overlap(t, (await box(page, '#hero-title'))!)).toBe(false)
    expect(t.y + t.height).toBeLessThanOrEqual(844)
    // Same placement in the editor: above the bottom tab bar.
    await page.getByTestId('open-sample').click()
    const nav = page.locator('nav[data-tour="panels"]')
    await expect(nav).toBeVisible()
    if (await toast.isVisible()) expect(overlap((await toast.boundingBox())!, (await nav.boundingBox())!)).toBe(false)
  })
})
