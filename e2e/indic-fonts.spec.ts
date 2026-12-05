import { expect, test, type Page } from '@playwright/test'
import { skipTour } from './helpers'

// Bengali and Hindi text must render with the bundled Noto faces wherever it is drawn, even on a
// machine with no Indic system font (headless Chromium on Linux has none): the timeline word chips
// (canvas, #31) and font-mono labels (#34). The faces stay script-only so Latin text never fetches them.

test.beforeEach(({ page }) => skipTour(page))

function trackErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  return errors
}

interface Chip {
  x: number
  ink: number
  mask: string
}

/**
 * The caption chips on the timeline canvas: each chip starts with a 2 px yellow bar; the text
 * sits right of it. Returns a binary ink mask of each chip's first 44 px of text.
 */
async function readChips(page: Page): Promise<Chip[]> {
  return page.getByTestId('timeline').evaluate((el) => {
    const c = el.querySelector('canvas')
    const ctx = c?.getContext('2d')
    if (!c || !ctx) return []
    const dpr = c.width / parseFloat(c.style.width)
    const data = ctx.getImageData(0, 0, c.width, c.height).data
    const px = (x: number, y: number) => {
      const i = (Math.round(y) * c.width + Math.round(x)) * 4
      return [data[i], data[i + 1], data[i + 2], data[i + 3]]
    }
    const isBar = ([r, g, b, a]: number[]) => a > 200 && r > 235 && g > 180 && g < 225 && b < 70
    const barY = 88 * dpr
    const starts: number[] = []
    for (let x = 0; x < c.width; x++) if (isBar(px(x, barY)) && (x === 0 || !isBar(px(x - 1, barY)))) starts.push(x)
    return starts.map((x0) => {
      let mask = ''
      let ink = 0
      for (let y = 78 * dpr; y < 100 * dpr; y++)
        for (let x = x0 + 6 * dpr; x < Math.min(c.width, x0 + 50 * dpr); x++) {
          const p = px(x, y)
          const on = p[3] > 140 && !isBar(p)
          mask += on ? '1' : '0'
          if (on) ink++
        }
      return { x: x0 / dpr, ink, mask }
    })
  })
}

const distance = (a: string, b: string) => {
  let d = 0
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) d++
  return d + Math.abs(a.length - b.length)
}

test('timeline word chips draw Hindi and Bengali glyphs, not tofu boxes (#31)', async ({ page }) => {
  const errors = trackErrors(page)
  await page.goto('./')
  await page.getByTestId('file-input').setInputFiles('e2e/fixtures/tiny.mp4')
  await expect(page.getByTestId('preview-canvas')).toBeVisible()
  await page.getByTestId('import-captions').setInputFiles('e2e/fixtures/indic.srt')
  await expect(page.getByTestId('transcript')).toContainText('কলম')

  // The chips use weight 600; the canvas cannot fetch it by itself, so the timeline must have.
  await expect
    .poll(() =>
      page.evaluate(() =>
        ['Noto Sans Devanagari', 'Noto Sans Bengali'].every((fam) =>
          [...document.fonts].some((f) => f.family.replace(/["']/g, '') === fam && f.weight === '600' && f.status === 'loaded'),
        ),
      ),
    )
    .toBe(true)

  // Same number of code points per pair (कलम। / नमक।, কলম। / নরম।): drawn as missing-glyph
  // boxes the two chips of a pair are pixel-identical; drawn with real glyphs they differ.
  await expect
    .poll(
      async () => {
        const chips = await readChips(page)
        if (chips.length !== 4 || chips.some((c) => c.ink < 20)) return `chips: ${chips.map((c) => c.ink).join(',')}`
        const hi = distance(chips[0].mask, chips[1].mask) / Math.max(chips[0].ink, chips[1].ink)
        const bn = distance(chips[2].mask, chips[3].mask) / Math.max(chips[2].ink, chips[3].ink)
        return hi > 0.25 && bn > 0.25 ? 'glyphs' : `too similar hi=${hi.toFixed(2)} bn=${bn.toFixed(2)}`
      },
      { timeout: 15_000 },
    )
    .toBe('glyphs')

  const lane = page.getByTestId('timeline')
  await lane.screenshot({ path: test.info().outputPath('indic-timeline-chips.png') })
  await test.info().attach('indic-timeline-chips', { path: test.info().outputPath('indic-timeline-chips.png'), contentType: 'image/png' })
  expect(errors).toEqual([])
})

for (const [locale, family, script] of [
  ['bn', 'Noto Sans Bengali', '\\u0980-\\u09FF'],
  ['hi', 'Noto Sans Devanagari', '\\u0900-\\u097F'],
] as const) {
  test(`${locale}: font-mono labels render with ${family} (#34)`, async ({ page }) => {
    const errors = trackErrors(page)
    await page.goto(`./${locale}/`)
    const found = await page.evaluate((range) => {
      const re = new RegExp(`[${range}]`)
      // A visible translated label, section kickers (<p class="font-mono">) first.
      const visible = [...document.querySelectorAll<HTMLElement>('.font-mono')].filter(
        (e) => re.test(e.textContent ?? '') && e.checkVisibility() && e.getBoundingClientRect().height >= 10,
      )
      const el = visible.find((e) => e.tagName === 'P') ?? visible[0]
      if (!el) return null
      el.setAttribute('data-indic-probe', '')
      el.scrollIntoView({ block: 'center' })
      return { text: el.textContent, family: getComputedStyle(el).fontFamily }
    }, script)
    expect(found, 'a translated font-mono label on the page').not.toBeNull()
    expect(found!.family).toContain(family)

    // Ask Chromium which fonts it actually used to draw the label.
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('DOM.enable')
    await cdp.send('CSS.enable')
    await expect
      .poll(
        async () => {
          await page.evaluate(() => document.fonts.ready)
          const { root } = await cdp.send('DOM.getDocument', { depth: -1 })
          const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '[data-indic-probe]' })
          const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId })
          // Platform names carry the weight ("Noto Sans Bengali Medium").
          return fonts.some((f) => f.familyName.startsWith(family) && f.glyphCount > 0)
        },
        { timeout: 10_000 },
      )
      .toBe(true)

    const probe = page.locator('[data-indic-probe]')
    await probe.screenshot({ path: test.info().outputPath(`indic-mono-${locale}.png`) })
    await test.info().attach(`indic-mono-${locale}`, { path: test.info().outputPath(`indic-mono-${locale}.png`), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
}

test('every bundled Bengali / Devanagari face is script-only (unicode-range), so Latin text never fetches it', async ({ page }) => {
  await page.goto('./')
  // On English pages the Indic stylesheet is added once the page is idle (mobile LCP, #22).
  const read = () =>
    page.evaluate(() =>
      [...document.fonts]
        .filter((f) => /Noto Sans (Bengali|Devanagari)/.test(f.family))
        .map((f) => ({ family: f.family.replace(/["']/g, ''), weight: f.weight, range: f.unicodeRange, display: f.display })),
    )
  await expect.poll(async () => (await read()).length, { timeout: 15_000 }).toBeGreaterThan(0)
  const faces = await read()
  // 400 to 700 for both scripts, nothing else (no Latin subsets, no duplicate faces without a range).
  expect(faces).toHaveLength(8)
  for (const f of faces) {
    expect(f.display).toBe('swap')
    expect(f.range.toUpperCase()).not.toMatch(/U\+0+-10FFFF/)
    expect(f.range.toUpperCase()).toMatch(f.family === 'Noto Sans Bengali' ? /U\+0?980-0?9FE/ : /U\+0?900-0?97F/)
  }
})
