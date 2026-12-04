/**
 * <head> tags and JSON-LD for each public page. Pure functions: the build (scripts/prerender.mjs)
 * writes them into the static HTML, and src/seo/head.test.ts checks them.
 */
import { dictionaries, type MessageKey } from '../i18n'
import { GUIDES } from './guides'
import { COMPARE, PRIVACY, ABOUT } from './site/content'
import { parentOf, sitePageOf } from './site/routes'
import { vsPage } from './site/vs'
import { alternatesOf, canonicalOf, ROUTES, SITE_URL, type SeoLocale, type SeoRoute } from './routes'

const OG_LOCALE: Record<SeoLocale, string> = { en: 'en_US', bn: 'bn_IN', hi: 'hi_IN' }
export const OG_WIDTH = 1200
export const OG_HEIGHT = 630

const APP_ID = `${SITE_URL}#app`
const SITE_ID = `${SITE_URL}#website`

/** HTML attribute / text escaping for values we put in the head. */
export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

export function ogImageUrl(route: SeoRoute): string {
  return `${SITE_URL}og/${route.ogImage}`
}

function homeOf(locale: SeoLocale): SeoRoute {
  return ROUTES.find((r) => r.kind === 'home' && r.locale === locale) ?? ROUTES[0]
}

/** A FAQ in the page's language (the landing's or the live page's), straight from the interface dictionaries. */
function dictionaryFaq(locale: SeoLocale, prefix: 'faq' | 'live.faq'): { q: string; a: string }[] {
  const dict: Partial<Record<MessageKey, string>> = dictionaries[locale] ?? {}
  const en: Partial<Record<MessageKey, string>> = dictionaries.en ?? {}
  const out: { q: string; a: string }[] = []
  for (let n = 1; ; n++) {
    const q = `${prefix}.${n}.q` as MessageKey
    const a = `${prefix}.${n}.a` as MessageKey
    if (!en[q]) break
    out.push({ q: dict[q] ?? en[q] ?? '', a: dict[a] ?? en[a] ?? '' })
  }
  return out
}

export function faqOf(route: SeoRoute): { q: string; a: string }[] {
  if (route.kind === 'site') return siteFaq(route)
  if (route.kind === 'home') return dictionaryFaq(route.locale, 'faq')
  if (route.kind === 'live') return dictionaryFaq(route.locale, 'live.faq')
  return GUIDES[route.id]?.faq ?? []
}

/** The visible FAQ of a company page (compare hub, vs pages, privacy, about), if it has one. */
function siteFaq(route: SeoRoute): { q: string; a: string }[] {
  const kind = sitePageOf(route.id)
  if (kind === 'vs') return vsPage(route.id).faq
  const page = kind === 'compare' ? COMPARE : kind === 'privacy' ? PRIVACY : kind === 'about' ? ABOUT : null
  return page?.[route.locale].faq ?? []
}

const APP_NODE = {
  '@type': ['SoftwareApplication', 'WebApplication'],
  '@id': APP_ID,
  name: 'OpenCaptions',
  alternateName: 'OpenCaptions: free animated captions',
  url: SITE_URL,
  image: `${SITE_URL}og/home.png`,
  screenshot: 'https://raw.githubusercontent.com/aniruddhaadak80/OpenCaptions/main/docs/assets/screenshots/editor-dark.png',
  description:
    'Free, open-source animated captions in your browser: 38 word-by-word styles, edit by text, silence and filler cutting, face-tracking 9:16 reframing, on-device AI clips and MP4 export. No uploads, no sign-up, no watermark.',
  applicationCategory: 'MultimediaApplication',
  applicationSubCategory: 'Video editing, captions and subtitles',
  operatingSystem: 'Windows, macOS, Linux, ChromeOS, Android, iOS (any modern web browser)',
  browserRequirements: 'Requires JavaScript. WebGPU recommended; WebAssembly fallback.',
  softwareVersion: '0.3.0',
  inLanguage: ['en', 'bn', 'hi'],
  isAccessibleForFree: true,
  license: 'https://opensource.org/licenses/MIT',
  offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD', availability: 'https://schema.org/InStock' },
  featureList: [
    'Word-by-word animated captions with on-device Whisper (99 languages)',
    '38 animated caption styles, custom fonts and brand kits',
    'Edit the video by editing the transcript',
    'Silence, filler-word and bad-take cutting',
    'Face-tracking reframe to 9:16, 1:1 and 16:9 with auto-zoom',
    'On-device AI clip finder with virality scores, hook titles and hashtags',
    'On-device caption translation (dual-line subtitles)',
    'Live captions from a microphone or browser tab, with a transparent OBS overlay',
    'MP4, GIF and transparent WebM overlay export with no watermark',
    'SRT, VTT, ASS and JSON subtitle export',
    'English, Bengali and Hindi interface',
    'Works offline as an installable app (PWA)',
  ],
  author: { '@type': 'Person', name: 'Aniruddha Adak', url: 'https://github.com/aniruddhaadak80', sameAs: ['https://dev.to/aniruddhaadak'] },
  sameAs: ['https://github.com/aniruddhaadak80/OpenCaptions'],
}

/** Schema.org graph for a page: the app, the site, the page, its breadcrumb and its FAQ. */
export function jsonLdOf(route: SeoRoute): Record<string, unknown> {
  const url = canonicalOf(route)
  const graph: Record<string, unknown>[] = [
    APP_NODE,
    { '@type': 'WebSite', '@id': SITE_ID, url: SITE_URL, name: 'OpenCaptions', inLanguage: ['en', 'bn', 'hi'], publisher: APP_NODE.author },
  ]
  const page: Record<string, unknown> = {
    '@type': 'WebPage',
    '@id': `${url}#webpage`,
    url,
    name: route.title,
    description: route.description,
    inLanguage: route.locale,
    isPartOf: { '@id': SITE_ID },
    about: { '@id': APP_ID },
    dateModified: route.updated,
    primaryImageOfPage: { '@type': 'ImageObject', url: ogImageUrl(route), width: OG_WIDTH, height: OG_HEIGHT },
  }
  const faq = faqOf(route)
  if (faq.length) {
    page['@type'] = ['WebPage', 'FAQPage']
    page.mainEntity = faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } }))
  }
  if (route.kind !== 'home') {
    // Mirrors the visible breadcrumb: the home page in the page's language, a parent page when
    // there is one (vs pages sit under the compare hub), then the page.
    const parentId = route.kind === 'site' ? parentOf(route.id) : null
    const parent = parentId ? (ROUTES.find((r) => r.group === parentId && r.locale === route.locale) ?? ROUTES.find((r) => r.id === parentId)) : undefined
    const items = [
      { name: 'OpenCaptions', item: canonicalOf(homeOf(route.locale)) },
      ...(parent ? [{ name: parent.name, item: canonicalOf(parent) }] : []),
      { name: route.name, item: url },
    ]
    page.breadcrumb = {
      '@type': 'BreadcrumbList',
      '@id': `${url}#breadcrumb`,
      itemListElement: items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, name: it.name, item: it.item })),
    }
  }
  graph.push(page)
  return { '@context': 'https://schema.org', '@graph': graph }
}

/** JSON for a <script> body: `<` is escaped so the text can never close the tag. */
export function jsonLdScript(route: SeoRoute): string {
  return `<script type="application/ld+json">${JSON.stringify(jsonLdOf(route)).replace(/</g, '\\u003c')}</script>`
}

/** The page-specific <head> tags, one per line. */
export function headTags(route: SeoRoute): string {
  const e = escapeHtml
  const url = canonicalOf(route)
  const alts = alternatesOf(route)
  const img = ogImageUrl(route)
  const lines = [
    `<title>${e(route.title)}</title>`,
    `<meta name="description" content="${e(route.description)}" />`,
    `<link rel="canonical" href="${e(url)}" />`,
  ]
  if (alts.length > 1) {
    for (const a of alts) lines.push(`<link rel="alternate" hreflang="${a.locale}" href="${e(canonicalOf(a))}" />`)
    const fallback = alts.find((a) => a.locale === 'en') ?? alts[0]
    lines.push(`<link rel="alternate" hreflang="x-default" href="${e(canonicalOf(fallback))}" />`)
  }
  lines.push(
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="OpenCaptions" />`,
    `<meta property="og:url" content="${e(url)}" />`,
    `<meta property="og:title" content="${e(route.ogTitle)}" />`,
    `<meta property="og:description" content="${e(route.description)}" />`,
    `<meta property="og:image" content="${e(img)}" />`,
    `<meta property="og:image:type" content="image/png" />`,
    `<meta property="og:image:width" content="${OG_WIDTH}" />`,
    `<meta property="og:image:height" content="${OG_HEIGHT}" />`,
    `<meta property="og:image:alt" content="${e(route.ogAlt)}" />`,
    `<meta property="og:locale" content="${OG_LOCALE[route.locale]}" />`,
    ...alts.filter((a) => a.locale !== route.locale).map((a) => `<meta property="og:locale:alternate" content="${OG_LOCALE[a.locale]}" />`),
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${e(route.ogTitle)}" />`,
    `<meta name="twitter:description" content="${e(route.description)}" />`,
    `<meta name="twitter:image" content="${e(img)}" />`,
    `<meta name="twitter:image:alt" content="${e(route.ogAlt)}" />`,
    jsonLdScript(route),
  )
  return lines.join('\n    ')
}

/** sitemap.xml with every page, its lastmod and its hreflang alternates. */
export function sitemapXml(): string {
  const urls = ROUTES.map((r) => {
    const alts = alternatesOf(r)
    const links =
      alts.length > 1
        ? [
            ...alts.map((a) => `    <xhtml:link rel="alternate" hreflang="${a.locale}" href="${escapeHtml(canonicalOf(a))}"/>`),
            `    <xhtml:link rel="alternate" hreflang="x-default" href="${escapeHtml(canonicalOf(alts.find((a) => a.locale === 'en') ?? alts[0]))}"/>`,
          ]
        : []
    return [`  <url>`, `    <loc>${escapeHtml(canonicalOf(r))}</loc>`, `    <lastmod>${r.updated}</lastmod>`, ...links, `  </url>`].join('\n')
  })
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...urls,
    '</urlset>',
    '',
  ].join('\n')
}
