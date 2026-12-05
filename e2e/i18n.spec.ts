import { expect, test, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { ar } from '../src/i18n/ar'
import { de } from '../src/i18n/de'
import { en, type LocaleMessages } from '../src/i18n/en'
import { es } from '../src/i18n/es'
import { fr } from '../src/i18n/fr'
import { gu } from '../src/i18n/gu'
import { id } from '../src/i18n/id'
import { ja } from '../src/i18n/ja'
import { mr } from '../src/i18n/mr'
import { ptBR } from '../src/i18n/pt-BR'
import { ta } from '../src/i18n/ta'
import { te } from '../src/i18n/te'
import { ur } from '../src/i18n/ur'
import { setLanguage, skipTour } from './helpers'

/** The twelve UI languages added for issue #7, with the strings each page must show. */
const LOCALES: { id: string; tag: string; dir: 'ltr' | 'rtl'; dict: LocaleMessages }[] = [
  { id: 'es', tag: 'es', dir: 'ltr', dict: es },
  { id: 'pt-BR', tag: 'pt-BR', dir: 'ltr', dict: ptBR },
  { id: 'fr', tag: 'fr', dir: 'ltr', dict: fr },
  { id: 'de', tag: 'de', dir: 'ltr', dict: de },
  { id: 'id', tag: 'id', dir: 'ltr', dict: id },
  { id: 'ar', tag: 'ar', dir: 'rtl', dict: ar },
  { id: 'ur', tag: 'ur', dir: 'rtl', dict: ur },
  { id: 'ta', tag: 'ta', dir: 'ltr', dict: ta },
  { id: 'te', tag: 'te', dir: 'ltr', dict: te },
  { id: 'mr', tag: 'mr', dir: 'ltr', dict: mr },
  { id: 'gu', tag: 'gu', dir: 'ltr', dict: gu },
  { id: 'ja', tag: 'ja', dir: 'ltr', dict: ja },
]

const VIEWPORTS = [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
] as const

const SHOTS = 'test-results/i18n'

/**
 * Visible controls whose label does not fit: text wider than the box (clipped or spilling out),
 * or a box that pokes outside the viewport. Elements styled to truncate (`truncate`) are by design.
 */
async function overflowing(page: Page, scope = 'body'): Promise<string[]> {
  return page.locator(scope).evaluate((root) => {
    const out: string[] = []
    const vw = document.documentElement.clientWidth
    for (const el of root.querySelectorAll<HTMLElement>('button, a[href], [role="tab"], [role="radio"], label[data-testid]')) {
      const r = el.getBoundingClientRect()
      if (!r.width || !r.height) continue
      const style = getComputedStyle(el)
      if (style.visibility === 'hidden' || el.closest('[aria-hidden="true"], .sr-only, [inert]')) continue
      // Skip controls inside a horizontal scroller (tab strips, carousels): they scroll by design.
      let scroller: HTMLElement | null = el.parentElement
      let inScroller = false
      while (scroller && scroller !== document.body) {
        const ox = getComputedStyle(scroller).overflowX
        if ((ox === 'auto' || ox === 'scroll') && scroller.scrollWidth > scroller.clientWidth + 1) inScroller = true
        scroller = scroller.parentElement
      }
      const label = (el.getAttribute('data-testid') || el.textContent?.trim() || el.getAttribute('aria-label') || `<${el.tagName.toLowerCase()} unlabelled class="${el.className}">`).trim().slice(0, 80)
      const truncates = el.matches('.truncate, .text-ellipsis') || el.querySelector('.truncate, .text-ellipsis')
      if (!truncates && el.scrollWidth > el.clientWidth + 2 && el.textContent?.trim()) out.push(`text overflows: ${label} (${el.scrollWidth}>${el.clientWidth})`)
      if (!inScroller && (r.left < -1 || r.right > vw + 1)) out.push(`off-screen: ${label} (${Math.round(r.left)}..${Math.round(r.right)} of ${vw})`)
    }
    if (document.documentElement.scrollWidth > vw + 1) out.push(`page scrolls sideways: ${document.documentElement.scrollWidth} > ${vw}`)
    return out
  }, undefined)
}

async function openEditor(page: Page) {
  await page.getByTestId('file-input').setInputFiles('e2e/fixtures/tiny.mp4')
  await expect(page.getByTestId('preview-canvas')).toBeVisible()
  await page.getByTestId('import-captions').setInputFiles('e2e/fixtures/tiny.srt')
  await expect(page.getByTestId('transcript')).toContainText('OpenCaptions')
}

test.beforeAll(() => mkdirSync(SHOTS, { recursive: true }))
test.beforeEach(({ page }) => skipTour(page))

for (const vp of VIEWPORTS) {
  test.describe(`${vp.name} ${vp.width}px`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } })

    for (const loc of LOCALES) {
      test(`${loc.id}: landing + editor are fully translated, fit, and lay out ${loc.dir}`, async ({ page }) => {
        const errors: string[] = []
        page.on('pageerror', (e) => errors.push(e.message))
        page.on('console', (m) => {
          if (m.type() === 'error') errors.push(m.text())
        })

        // Switch with the language picker, as a person would.
        await page.goto('./')
        await setLanguage(page, loc.id)
        const html = page.locator('html')
        await expect(html).toHaveAttribute('lang', loc.tag)
        await expect(html).toHaveAttribute('dir', loc.dir)

        // Landing: translated hero, drop zone and sample button; nothing in English.
        await expect(page.getByRole('heading', { level: 1 })).toContainText(loc.dict['hero.title.1'])
        await expect(page.getByTestId('dropzone')).toContainText(loc.dict['hero.drop'])
        await expect(page.getByTestId('open-sample')).toContainText(loc.dict['hero.sample'])
        await expect(page.locator('body')).not.toContainText(en['hero.subtitle'])
        // The picker labels itself in the new language and lists every language by its own name.
        const picker = page.getByTestId('language-menu').filter({ visible: true }).first()
        await expect(picker).toHaveAttribute('aria-label', loc.dict['nav.language'])
        await expect(picker).toHaveAttribute('data-value', loc.id)
        await picker.click()
        const menu = page.getByTestId('language-menu-menu')
        await expect(menu.locator('[data-value="ja"]')).toHaveText('日本語')
        await expect(menu.locator('[data-value="ar"]')).toHaveText('العربية')
        await picker.click()
        await expect(menu).toHaveCount(0)

        // Webfonts for the script are on the page (lazy chunk) once the UI uses it.
        if (['ta', 'te', 'gu', 'ar', 'ur', 'ja'].includes(loc.id)) {
          const family = { ta: 'Noto Sans Tamil', te: 'Noto Sans Telugu', gu: 'Noto Sans Gujarati', ar: 'Noto Sans Arabic', ur: 'Noto Nastaliq Urdu', ja: 'Noto Sans JP' }[loc.id]!
          await expect
            .poll(() => page.evaluate((f) => [...document.fonts].some((ff) => ff.family.replace(/"/g, '') === f && ff.status === 'loaded'), family))
            .toBe(true)
        }

        await page.evaluate(() => document.fonts.ready)
        expect(await overflowing(page, 'header')).toEqual([])
        expect(await overflowing(page, '#main')).toEqual([])
        await page.screenshot({ path: `${SHOTS}/${loc.id}-${vp.width}-landing.png` })

        // RTL: the logo sits at the right edge of the header, the controls at the left.
        if (loc.dir === 'rtl') {
          const logo = await page.locator('header a[href="#main"]').first().boundingBox()
          const controls = await page.getByTestId('theme-toggle').first().boundingBox()
          expect(logo && controls && logo.x > controls.x).toBe(true)
        }

        // Editor.
        await openEditor(page)
        await expect(page.getByTestId('open-export')).toContainText(loc.dict['editor.export'])
        await expect(page.locator('body')).not.toContainText(en['editor.wordHint'])
        if (vp.width >= 1024) {
          await expect(page.getByTestId('panel-style')).toContainText(loc.dict['editor.panel.style'])
          // The timeline keeps the video's left-to-right clock in every language.
          await expect(page.locator('[role="slider"]').first().locator('xpath=ancestor::*[@dir="ltr"][1]')).toHaveCount(1)
          // Style descriptions in the gallery are translated too.
          await expect(page.getByTestId('style-hormozi')).toContainText(loc.dict['style.tagline.hormozi'])
          await expect(page.getByTestId('style-hormozi')).not.toContainText(en['style.tagline.hormozi'])
        }
        // Back / play / forward and the clock read left to right in every language.
        await expect(page.getByTestId('player-bar')).toHaveAttribute('dir', 'ltr')
        // The (English) transcript keeps its own direction inside an RTL UI.
        await expect(page.getByTestId('transcript')).toHaveAttribute('dir', 'ltr')
        await page.evaluate(() => document.fonts.ready)
        await page.waitForTimeout(300)
        expect(await overflowing(page)).toEqual([])
        await page.screenshot({ path: `${SHOTS}/${loc.id}-${vp.width}-editor.png` })

        if (loc.dir === 'rtl' && vp.width >= 1024) {
          // Panels and preview swap sides: the export button is left of the back button.
          const back = await page.locator('header').first().locator('button').first().boundingBox()
          const exportBtn = await page.getByTestId('open-export').boundingBox()
          expect(back && exportBtn && back.x > exportBtn.x).toBe(true)
        }

        // The choice survives a reload.
        await page.goto('./')
        await expect(html).toHaveAttribute('lang', loc.tag)
        expect(errors).toEqual([])
      })
    }
  })
}

test.describe('first visit follows the browser language', () => {
  test.use({ locale: 'pt-PT' })
  test('pt-PT browser gets Português (Brasil)', async ({ page }) => {
    await page.goto('./')
    await expect(page.locator('html')).toHaveAttribute('lang', 'pt-BR')
    await expect(page.getByRole('heading', { level: 1 })).toContainText(ptBR['hero.title.1'])
  })
})

test.describe('first visit, right-to-left browser', () => {
  test.use({ locale: 'ar-EG' })
  test('ar-EG browser gets Arabic, right to left', async ({ page }) => {
    await page.goto('./')
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
    await expect(page.getByRole('heading', { level: 1 })).toContainText(ar['hero.title.1'])
  })
})

test.describe('Whisper language list', () => {
  test.use({ locale: 'ja-JP' })
  test('names transcription languages in the UI language', async ({ page }) => {
    await page.goto('./')
    await page.getByTestId('file-input').setInputFiles('e2e/fixtures/tiny.mp4')
    await page.getByTestId('transcribe-cta').click()
    // The header's UI-language picker is also labelled 言語; target the one in the transcribe dialog.
    const dialog = page.getByRole('dialog', { name: ja['transcribe.title'] })
    await expect(dialog).toBeVisible()
    const select = dialog.locator(`select[aria-label="${ja['transcribe.language']}"]`)
    await expect(select.locator('option[value="bn"]')).toHaveText('ベンガル語')
    await expect(select.locator('option[value="en"]')).toHaveText('英語')
  })
})

test('captions in Tamil and Arabic load their Noto face for the preview', async ({ page }) => {
  await page.goto('./')
  await page.getByTestId('file-input').setInputFiles('e2e/fixtures/tiny.mp4')
  await expect(page.getByTestId('preview-canvas')).toBeVisible()
  await page.getByTestId('import-captions').setInputFiles({
    name: 'multi.srt',
    mimeType: 'application/x-subrip',
    buffer: Buffer.from('1\n00:00:00,000 --> 00:00:01,500\nவணக்கம் நண்பர்களே\n\n2\n00:00:01,500 --> 00:00:03,000\nمرحبا بالجميع\n', 'utf8'),
  })
  await expect(page.getByTestId('transcript')).toContainText('வணக்கம்')
  await expect
    .poll(() =>
      page.evaluate(() => {
        const fams = new Set([...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/"/g, '')))
        return fams.has('Noto Sans Tamil') && fams.has('Noto Sans Arabic')
      }),
    )
    .toBe(true)
  await page.screenshot({ path: `${SHOTS}/captions-tamil-arabic.png` })
})
