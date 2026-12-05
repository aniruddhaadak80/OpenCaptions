/**
 * Build-time renderer (scripts/prerender.mjs). Renders each public page to static HTML so search
 * engines and link previews see real text; the browser then renders the same page on top of it.
 */
import { renderToString } from 'react-dom/server'
import { Landing } from '../components/Landing'
import { initLocale } from '../i18n'
import { LivePage } from '../live/LivePage'
import { GuidePage } from './GuidePage'
import { SitePage } from './SitePage'
import { headTags, sitemapXml } from './head'
import { OVERLAY_PATH, routeById, ROUTES } from './routes'

// Re-exported for scripts/prerender.mjs (a build entry, not a component module).
// eslint-disable-next-line react-refresh/only-export-components
export { ROUTES, OVERLAY_PATH, headTags, sitemapXml }

// eslint-disable-next-line react-refresh/only-export-components
export function renderRoute(id: string): string {
  const route = routeById(id)
  initLocale(route.locale)
  // Same wrapper as App renders around the landing, so the static markup matches the live page.
  if (route.kind === 'site') return renderToString(<div><SitePage route={route} /></div>)
  const page = route.kind === 'home' ? <Landing /> : route.kind === 'live' ? <LivePage route={route} /> : <GuidePage route={route} />
  return renderToString(<div>{page}</div>)
}
