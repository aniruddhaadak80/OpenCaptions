/**
 * Build-time renderer (scripts/prerender.mjs). Renders each public page to static HTML so search
 * engines and link previews see real text; the browser then renders the same page on top of it.
 */
import type { ReactNode } from 'react'
import { prerender } from 'react-dom/static'
import { Landing } from '../components/Landing'
import { initLocale, loadLocale } from '../i18n'
import { LivePage } from '../live/LivePage'
import { GuidePage } from './GuidePage'
import { SitePage } from './SitePage'
import { headTags, sitemapXml } from './head'
import { OVERLAY_PATH, routeById, ROUTES } from './routes'

// Re-exported for scripts/prerender.mjs (a build entry, not a component module).
// eslint-disable-next-line react-refresh/only-export-components
export { ROUTES, OVERLAY_PATH, headTags, sitemapXml }

// eslint-disable-next-line react-refresh/only-export-components
export async function renderRoute(id: string): Promise<string> {
  const route = routeById(id)
  // Bengali and Hindi are separate dictionary chunks: load the page's before rendering it (the
  // head tags and FAQ JSON-LD read the same dictionary afterwards).
  await loadLocale(route.locale)
  initLocale(route.locale)
  // Same wrapper as App renders around the landing, so the static markup matches the live page.
  const page =
    route.kind === 'home' ? (
      <Landing />
    ) : route.kind === 'live' ? (
      <LivePage route={route} />
    ) : route.kind === 'site' ? (
      <SitePage route={route} />
    ) : (
      <GuidePage route={route} />
    )
  // prerender (not renderToString) waits for the landing's lazy sections, so their full markup is
  // in the HTML, inside the Suspense boundaries the browser then hydrates one at a time. React 19
  // still "outlines" any finished boundary bigger than progressiveChunkSize (12.8 kB by default):
  // a hidden copy plus an inline $RC script that moves it into place. The CSP blocks inline
  // scripts, so those sections stayed hidden and hydration failed (#56). A static page has no
  // reason to stream, so every boundary is written in place.
  const html = await toHtml(<div>{page}</div>)
  const lower = html.toLowerCase()
  if (['<script', '<template', 'id="s:', '$rc('].some((m) => lower.includes(m))) throw new Error(`renderRoute(${id}): streamed (incomplete) markup`)
  return html
}

async function toHtml(node: ReactNode): Promise<string> {
  const { prelude } = await prerender(node, { progressiveChunkSize: Number.MAX_SAFE_INTEGER })
  return await new Response(prelude).text()
}
