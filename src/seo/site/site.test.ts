import { describe, expect, it } from 'vitest'
import { faqOf, headTags, jsonLdOf } from '../head'
import { ROUTES } from '../routes'
import { ABOUT, COMPARE, PRIVACY } from './content'
import { SITE_ROUTES, parentOf, sitePageOf } from './routes'
import { AS_OF, VS_PAGES } from './vs'

const https = (u: string) => new URL(u).protocol === 'https:'

describe('company pages', () => {
  it('are registered as SEO routes with unique paths', () => {
    for (const r of SITE_ROUTES) expect(ROUTES).toContain(r)
    const paths = ROUTES.map((r) => r.path)
    expect(new Set(paths).size).toBe(paths.length)
    expect(SITE_ROUTES.map((r) => r.path)).toEqual(
      expect.arrayContaining(['compare/', 'vs/submagic/', 'vs/opusclip/', 'vs/capcut/', 'vs/veed/', 'changelog/', 'roadmap/', 'privacy/', 'about/']),
    )
  })

  it('compare, privacy and about exist in English, Bengali and Hindi with hreflang', () => {
    for (const group of ['compare', 'privacy', 'about']) {
      const locales = ROUTES.filter((r) => r.group === group).map((r) => r.locale)
      expect(locales.sort()).toEqual(['bn', 'en', 'hi'])
      const head = headTags(ROUTES.find((r) => r.group === group && r.locale === 'bn')!)
      for (const l of ['en', 'bn', 'hi', 'x-default']) expect(head).toContain(`hreflang="${l}"`)
    }
    for (const loc of ['en', 'bn', 'hi'] as const) {
      expect(COMPARE[loc].rows).toHaveLength(4)
      expect(PRIVACY[loc].sections.map((s) => s.id)).toContain('offline')
      expect(ABOUT[loc].h1).toBeTruthy()
    }
  })

  it('every vs page has a route, dated prices and https sources', () => {
    for (const v of VS_PAGES) {
      expect(SITE_ROUTES.some((r) => r.id === v.id)).toBe(true)
      expect(sitePageOf(v.id)).toBe('vs')
      expect(parentOf(v.id)).toBe('compare')
      const price = v.rows.find((r) => r.label === 'Price')!
      expect(price.them).toContain(AS_OF)
      expect(v.sources.length).toBeGreaterThan(0)
      for (const s of v.sources) expect(https(s.url)).toBe(true)
      expect(v.theyWin.length).toBeGreaterThanOrEqual(3)
    }
    for (const loc of ['en', 'bn', 'hi'] as const) for (const row of COMPARE[loc].rows) expect(row.price).toContain(AS_OF)
  })

  it('emits FAQPage and a three-level breadcrumb for vs pages', () => {
    const vs = ROUTES.find((r) => r.id === 'vs-veed')!
    expect(faqOf(vs).length).toBeGreaterThan(0)
    const graph = jsonLdOf(vs)['@graph'] as Record<string, unknown>[]
    const page = graph.find((n) => (n['@type'] as string[]).includes?.('FAQPage'))!
    expect(page).toBeTruthy()
    const crumbs = (page.breadcrumb as { itemListElement: unknown[] }).itemListElement
    expect(crumbs).toHaveLength(3)
  })

  it('changelog and roadmap have a breadcrumb but no FAQ', () => {
    for (const id of ['changelog', 'roadmap']) {
      const r = ROUTES.find((x) => x.id === id)!
      expect(faqOf(r)).toEqual([])
      const graph = jsonLdOf(r)['@graph'] as Record<string, unknown>[]
      expect(graph.some((n) => n['@type'] === 'WebPage' && n.breadcrumb)).toBe(true)
    }
  })
})
