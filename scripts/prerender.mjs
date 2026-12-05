// Prerender the public pages into static HTML after `vite build` (run by `npm run build`).
//
// For every route in src/seo/routes.ts this writes dist/<path>/index.html: the built index.html
// with the page's own <html lang>, title, description, canonical, hreflang, Open Graph / Twitter
// tags, JSON-LD and the page body rendered by React on the server, so crawlers and link previews
// read real text. The app then renders the same page in the browser (src/main.tsx).
// It also writes dist/404.html (GitHub Pages fallback, noindex), the live-captions overlay page
// (dist/live/overlay/, noindex) and dist/sitemap.xml.
import react from '@vitejs/plugin-react'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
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

// Every inline script that runs must be hashed in the page's CSP <meta> (vite.config.ts computes
// the hashes from index.html, before this step adds anything). React's streaming markup (inline
// $RC scripts, hidden <template>/S: segments) or any other inline script added here would be
// blocked in the browser (#56), so fail the build instead of shipping it.
function assertCspCoversInlineScripts(html, where) {
  const csp = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)"/)?.[1]
  if (!csp) throw new Error(`prerender: ${where} has no CSP <meta>`)
  const scriptSrc = csp.split(';').map((d) => d.trim()).find((d) => d.startsWith('script-src ')) ?? ''
  if (scriptSrc.includes("'unsafe-inline'")) throw new Error(`prerender: ${where} CSP allows 'unsafe-inline' scripts`)
  // The built page is our own markup: walk its <script> elements with a plain, case-insensitive
  // scan (the same way vite.config.ts hashes them) rather than an HTML-matching regexp.
  const lower = html.toLowerCase()
  for (let at = 0; ; ) {
    const open = lower.indexOf('<script', at)
    if (open < 0) break
    const tagEnd = lower.indexOf('>', open)
    const close = lower.indexOf('</script', tagEnd)
    if (tagEnd < 0 || close < 0) throw new Error(`prerender: ${where} has an unterminated <script>`)
    at = close + 8
    const attrs = lower.slice(open + 7, tagEnd)
    if (attrs.includes('src=') || attrs.includes('application/ld+json') || attrs.includes('application/json')) continue
    const code = html.slice(tagEnd + 1, close)
    const hash = `'sha256-${createHash('sha256').update(code).digest('base64')}'`
    if (!scriptSrc.includes(hash)) throw new Error(`prerender: ${where} has an inline script not hashed in its CSP: ${code.slice(0, 80)}`)
  }
}

function page({ lang, head, routeId, body, robots }) {
  let html = shell.replace(/<html lang="[^"]*"/, `<html lang="${lang}"`)
  html = html.replace(ANCHOR, (m) => `${m}\n    ${head}`)
  if (robots) html = html.replace(/<meta name="robots"[^>]*>/, `<meta name="robots" content="${robots}" />`)
  html = html.replace(ROOT, `<div id="root"${routeId ? ` data-route="${routeId}"` : ''}>${body}</div>`)
  assertCspCoversInlineScripts(html, routeId ?? 'page')
  return html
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
  writeFileSync(file, page({ lang: route.locale, head: headTags(route), routeId: route.id, body }))
}

// 4. 404 fallback: the landing, never indexed (GitHub Pages serves it with status 404).
writeFileSync(
  join(dist, '404.html'),
  page({ lang: 'en', head: '<title>Page not found · OpenCaptions</title>', body: await renderRoute('home'), robots: 'noindex' }),
)

// 5. Live-captions overlay for OBS: an empty, see-through page (no static text to flash in the
// Browser Source), never indexed and not in the sitemap. src/main.tsx renders it by path.
{
  const file = join(dist, OVERLAY_PATH, 'index.html')
  mkdirSync(dirname(file), { recursive: true })
  const html = page({ lang: 'en', head: '<title>OpenCaptions live overlay</title>', body: '', robots: 'noindex, nofollow' })
  writeFileSync(file, html.replace(/<html lang="en"/, '<html lang="en" data-overlay="transparent"'))
}

// 6. Sitemap with lastmod and hreflang alternates for every page.
writeFileSync(join(dist, 'sitemap.xml'), sitemapXml())

console.log(`prerendered ${ROUTES.length} pages + 404.html + live overlay + sitemap.xml (base ${base})`)
