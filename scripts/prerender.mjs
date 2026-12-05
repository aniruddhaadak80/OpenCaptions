// Prerender the public pages into static HTML after `vite build` (run by `npm run build`).
//
// For every route in src/seo/routes.ts this writes dist/<path>/index.html: the built index.html
// with the page's own <html lang>, title, description, canonical, hreflang, Open Graph / Twitter
// tags, JSON-LD and the page body rendered by React on the server, so crawlers and link previews
// read real text. The app then renders the same page in the browser (src/main.tsx -> src/boot.tsx).
// It also writes dist/404.html (GitHub Pages fallback, noindex), the live-captions overlay page
// (dist/live/overlay/, noindex) and dist/sitemap.xml.
import react from '@vitejs/plugin-react'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'vite'

const base = process.env.BASE_PATH ?? '/'
const dist = 'dist'
const ssrOut = 'node_modules/.oc-ssr'

// 1. Server build of the page renderer (same base, so asset URLs match the client build).
await build({
  configFile: false,
  base,
  publicDir: false,
  logLevel: 'warn',
  plugins: [react()],
  worker: { format: 'es' },
  build: { ssr: 'src/seo/entry-server.tsx', outDir: ssrOut, emptyOutDir: true, minify: false, target: 'node20' },
})
const ssr = await import(`${pathToFileURL(join(ssrOut, 'entry-server.js')).href}?t=${Date.now()}`)
const { ROUTES, OVERLAY_PATH, headTags, renderRoute, sitemapXml } = ssr

// 2. Template: the built index.html minus everything that is per page.
const template = readFileSync(join(dist, 'index.html'), 'utf8')
const PER_PAGE = [
  /\s*<title>[\s\S]*?<\/title>/g,
  /\s*<meta name="(?:description|keywords)"[^>]*>/g,
  /\s*<meta (?:property="og:|name="twitter:)[^>]*>/g,
  /\s*<link rel="(?:canonical|alternate)"[^>]*>/g,
  /\s*<script type="application\/ld\+json">[\s\S]*?<\/script>/g,
  /\s*<noscript>[\s\S]*?<\/noscript>/g,
]
let shell = template
for (const re of PER_PAGE) shell = shell.replace(re, '')
const ANCHOR = /<meta name="color-scheme"[^>]*>/
const ROOT = '<div id="root"></div>'
if (!ANCHOR.test(shell) || !shell.includes(ROOT)) throw new Error('prerender: dist/index.html has no color-scheme meta or empty #root')

function page({ lang, head, routeId, body, robots }) {
  let html = shell.replace(/<html lang="[^"]*"/, `<html lang="${lang}"`)
  html = html.replace(ANCHOR, (m) => `${m}\n    ${head}`)
  if (robots) html = html.replace(/<meta name="robots"[^>]*>/, `<meta name="robots" content="${robots}" />`)
  return html.replace(ROOT, `<div id="root"${routeId ? ` data-route="${routeId}"` : ''}>${body}</div>`)
}

// Bengali / Devanagari faces: render-blocking only on pages written in those scripts (elsewhere
// src/lib/indic-css.ts adds the stylesheet once the page is idle). The client bundle imports the
// file with ?url, so the right asset is the indic-fonts stylesheet whose full URL the app names.
const INDIC_LOCALES = new Set(['bn', 'hi', 'mr'])
// The ?url import compiles to the stylesheet's full URL (base included) inside the app chunk.
const jsText = readdirSync(join(dist, 'assets'))
  .filter((f) => f.endsWith('.js'))
  .map((f) => readFileSync(join(dist, 'assets', f), 'utf8'))
  .join('\n')
const indicFiles = readdirSync(join(dist, 'assets')).filter((f) => /^indic-fonts-[\w-]+\.css$/.test(f))
let indicCss = indicFiles.filter((f) => jsText.includes(`${base}assets/${f}`))
if (!indicCss.length) indicCss = indicFiles.filter((f) => jsText.includes(f))
if (indicCss.length !== 1) throw new Error(`prerender: expected one indic-fonts stylesheet named by the app bundle, found ${indicCss.length}`)
if (!/@font-face/.test(readFileSync(join(dist, 'assets', indicCss[0]), 'utf8')) || /@fontsource\//.test(readFileSync(join(dist, 'assets', indicCss[0]), 'utf8')))
  throw new Error(`prerender: ${indicCss[0]} is not a built stylesheet (font URLs unresolved)`)
const INDIC_LINK = `<link rel="stylesheet" crossorigin href="${base}assets/${indicCss[0]}">`
// The page's own script faces are preloaded too: they then arrive with the Latin ones, before the
// first paint, instead of swapping in afterwards and shifting the hero (CLS on /bn/ and /hi/).
const assetFiles = readdirSync(join(dist, 'assets'))
function scriptPreloads(locale) {
  const script = locale === 'bn' ? 'bengali-bengali' : 'devanagari-devanagari'
  const files = assetFiles.filter((f) => new RegExp(`^noto-sans-${script}-[4-7]00-normal-[\\w-]+\\.woff2$`).test(f))
  if (files.length !== 4) throw new Error(`prerender: expected 4 ${script} faces, found ${files.length}`)
  return files.map((f) => `<link rel="preload" href="${base}assets/${f}" as="font" type="font/woff2" crossorigin>`).join('\n    ')
}

// 3. One file per route, with sanity checks a crawler would care about.
const seen = { title: new Set(), description: new Set() }
for (const route of ROUTES) {
  for (const k of ['title', 'description']) {
    if (seen[k].has(route[k])) throw new Error(`prerender: duplicate ${k} on ${route.id}`)
    seen[k].add(route[k])
  }
  if (!existsSync(join('public', 'og', route.ogImage))) throw new Error(`prerender: missing public/og/${route.ogImage} (run npm run og)`)
  const body = await renderRoute(route.id)
  const h1s = body.match(/<h1[\s>]/g)?.length ?? 0
  if (h1s !== 1) throw new Error(`prerender: ${route.id} renders ${h1s} <h1> elements`)
  const file = join(dist, route.path, 'index.html')
  mkdirSync(dirname(file), { recursive: true })
  const head = INDIC_LOCALES.has(route.locale) ? `${scriptPreloads(route.locale)}\n    ${INDIC_LINK}\n    ${headTags(route)}` : headTags(route)
  writeFileSync(file, page({ lang: route.locale, head, routeId: route.id, body }))
}

// 4. 404 fallback: the landing, never indexed (GitHub Pages serves it with status 404).
writeFileSync(
  join(dist, '404.html'),
  page({ lang: 'en', head: '<title>Page not found · OpenCaptions</title>', body: await renderRoute('home'), robots: 'noindex' }),
)

// 5. Live-captions overlay for OBS: an empty, see-through page (no static text to flash in the
// Browser Source), never indexed and not in the sitemap. src/boot.tsx renders it by path.
{
  const file = join(dist, OVERLAY_PATH, 'index.html')
  mkdirSync(dirname(file), { recursive: true })
  const html = page({ lang: 'en', head: '<title>OpenCaptions live overlay</title>', body: '', robots: 'noindex, nofollow' })
  writeFileSync(file, html.replace(/<html lang="en"/, '<html lang="en" data-overlay="transparent"'))
}

// 6. Sitemap with lastmod and hreflang alternates for every page.
writeFileSync(join(dist, 'sitemap.xml'), sitemapXml())

console.log(`prerendered ${ROUTES.length} pages + 404.html + live overlay + sitemap.xml (base ${base})`)
