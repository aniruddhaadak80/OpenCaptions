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
  // The first pass starts every React.lazy import of the page and waits for them. Left at that,
  // sections that resolve after the shell would be streamed out of order: hidden segments plus
  // inline $RC scripts, which the CSP blocks, so the static page would show only the first screen
  // and hydration would fail. In the second pass every lazy module is already resolved, so each
  // section renders in place, complete, inside the Suspense markers the browser hydrates one at a
  // time.
  await toHtml(<div>{page}</div>)
  const html = await toHtml(<div>{page}</div>)
  const streamed = /<script|<template|\$RC|hidden="" id="S:|hidden id="S:/.exec(html)
  if (streamed)
    throw new Error(`renderRoute(${id}): streamed (incomplete) markup near: ${html.slice(Math.max(0, streamed.index - 300), streamed.index + 200)}`)
  return html
}

async function toHtml(node: ReactNode): Promise<string> {
  // React outlines a finished boundary bigger than progressiveChunkSize (about 12 kB) into a hidden
  // segment that an inline script moves into place; a static, CSP-locked page needs every section
  // written in place instead.
  const { prelude } = await prerender(node, { progressiveChunkSize: Number.POSITIVE_INFINITY })
  return await new Response(prelude).text()
}
