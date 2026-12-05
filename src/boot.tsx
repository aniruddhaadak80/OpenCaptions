// The app itself, loaded by src/main.tsx right after the first paint.
import { StrictMode, startTransition, type ReactNode } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { App } from './app/App'
import { getLocale, initLocale, loadLocale } from './i18n'
import { stopEarlyInput } from './lib/early-input'
import { markHydrating } from './lib/hydrate-near'
import { loadIndicFontCss, loadIndicFontCssWhenIdle } from './lib/indic-css'
import { isOverlayPath } from './live/params'
import { matchRoute } from './seo/routes'

// Which public page this URL is. The static HTML already shows it (prerendered at build time);
// the service worker may answer any URL with index.html, so the path decides, not the markup.
const route = matchRoute(location.pathname, import.meta.env.BASE_URL)
// A page written in one language shows its interface in that language. The English home page
// keeps the visitor's saved or browser language, as before. Bengali and Hindi dictionaries are
// separate chunks, so wait for the page's one before the first render (no English flash, and the
// prerendered markup still matches).
if (route && (route.kind !== 'home' || route.locale !== 'en')) {
  await loadLocale(route.locale).catch(() => undefined)
  initLocale(route.locale)
}
// Bengali / Hindi faces (regular to bold, unicode-range subsets). Pages in those languages have
// the stylesheet in their <head> already; elsewhere it is added once the page is idle.
if (route && ['bn', 'hi', 'mr'].includes(route.locale)) void loadIndicFontCss()
else loadIndicFontCssWhenIdle()
if (route && document.title !== route.title) document.title = route.title

const root = document.getElementById('root')!

/**
 * Prerendered pages are hydrated: React adopts the static markup instead of rebuilding it, and
 * each lazy landing section (a Suspense boundary in the prerendered HTML) hydrates on its own
 * once its chunk arrives, in short tasks the browser can interleave with input (mobile TBT).
 * When the interface language differs from the page's (a saved choice on the English home page)
 * the markup cannot match, so that case renders from scratch instead.
 */
function mount(app: ReactNode, prerendered: boolean) {
  const tree = <StrictMode>{app}</StrictMode>
  // React listens from the moment its root exists; earlier presses are replayed by the App.
  stopEarlyInput()
  if (prerendered && route && root.firstElementChild && getLocale() === route.locale) {
    markHydrating()
    startTransition(() => {
      hydrateRoot(root, tree, {
        onRecoverableError(err) {
          // React recovers by rendering that part on the client. Count it so tests catch markup
          // drift between the build-time render and the browser.
          const w = window as { __ocHydrateErrors?: number }
          w.__ocHydrateErrors = (w.__ocHydrateErrors ?? 0) + 1
          if (import.meta.env.DEV) console.warn('[hydrate]', err)
        },
      })
    })
  } else {
    const r = createRoot(root)
    // A transition renders in time slices instead of one long task.
    startTransition(() => r.render(tree))
  }
}

if (isOverlayPath(location.pathname, import.meta.env.BASE_URL)) {
  // The OBS / pop-out caption overlay: just the captions, no app chrome.
  void import('./live/Overlay').then(({ Overlay }) => mount(<Overlay />, false))
} else if (route?.kind === 'live') {
  void import('./live/LivePage').then(({ LivePage }) => mount(<App page={<LivePage route={route} />} />, false))
} else if (route?.kind === 'site') {
  // Company pages (compare, vs, changelog, roadmap, privacy, about) load their own chunk.
  void import('./seo/SitePage').then(({ SitePage }) => mount(<App page={<SitePage route={route} />} />, false))
} else if (route?.kind === 'guide') {
  // Guide text loads only on guide pages; the static HTML stays on screen until it arrives.
  void import('./seo/GuidePage').then(({ GuidePage }) => mount(<App page={<GuidePage route={route} />} />, true))
} else {
  mount(<App />, route?.kind === 'home')
}
