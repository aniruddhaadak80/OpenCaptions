import { StrictMode, startTransition, type ReactNode } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import './styles/ui-fonts'
import './styles/index.css'
// Bengali / Hindi UI text: regular and medium weights (the caption renderer loads 700 itself).
// unicode-range keeps these from downloading until Bengali or Devanagari text is on screen.
import '@fontsource/noto-sans-bengali/bengali-400.css'
import '@fontsource/noto-sans-bengali/bengali-500.css'
import '@fontsource/noto-sans-bengali/bengali-600.css'
import '@fontsource/noto-sans-bengali/bengali-700.css'
import '@fontsource/noto-sans-devanagari/devanagari-400.css'
import '@fontsource/noto-sans-devanagari/devanagari-500.css'
import '@fontsource/noto-sans-devanagari/devanagari-600.css'
import '@fontsource/noto-sans-devanagari/devanagari-700.css'
import { App } from './app/App'
import { getLocale, initLocale } from './i18n'
import { matchRoute } from './seo/routes'

// Which public page this URL is. The static HTML already shows it (prerendered at build time);
// the service worker may answer any URL with index.html, so the path decides, not the markup.
const route = matchRoute(location.pathname, import.meta.env.BASE_URL)
// A page written in one language shows its interface in that language. The English home page
// keeps the visitor's saved or browser language, as before.
if (route && (route.kind === 'guide' || route.locale !== 'en')) initLocale(route.locale)
if (route && document.title !== route.title) document.title = route.title

const root = document.getElementById('root')!

/**
 * Prerendered pages are hydrated: React adopts the static markup instead of replacing it, so the
 * text a visitor (and Lighthouse) sees first stays on screen as the largest paint while the
 * bundle loads. When the interface language differs from the page's (a saved choice on the
 * English home page) the markup would not match, so that case renders from scratch as before.
 */
function mount(app: ReactNode) {
  const tree = <StrictMode>{app}</StrictMode>
  if (route && root.firstElementChild && getLocale() === route.locale) {
    // Hydrating inside a transition lets React yield to the browser every few milliseconds
    // instead of adopting the whole landing page in one long main-thread task (mobile TBT).
    startTransition(() => {
      hydrateRoot(root, tree, {
        onRecoverableError(err) {
          // React recovers by rendering on the client; count it so tests can catch markup drift.
          const w = window as { __ocHydrateErrors?: number }
          w.__ocHydrateErrors = (w.__ocHydrateErrors ?? 0) + 1
          if (import.meta.env.DEV) console.warn('[hydrate]', err)
        },
      })
    })
  } else {
    createRoot(root).render(tree)
  }
}

if (route?.kind === 'guide') {
  // Guide text loads only on guide pages; the static HTML stays on screen until it arrives.
  void import('./seo/GuidePage').then(({ GuidePage }) => mount(<App page={<GuidePage route={route} />} />))
} else {
  mount(<App />)
}
