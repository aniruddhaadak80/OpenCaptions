import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/index.css'
// Bengali / Hindi faces (regular to bold). Their unicode-range keeps them from downloading
// until Bengali or Devanagari text is on screen.
import './styles/indic-fonts.css'
import { App } from './app/App'
import { initLocale } from './i18n'
import { isOverlayPath } from './live/params'
import { matchRoute } from './seo/routes'

// Which public page this URL is. The static HTML already shows it (prerendered at build time);
// the service worker may answer any URL with index.html, so the path decides, not the markup.
const route = matchRoute(location.pathname, import.meta.env.BASE_URL)
// A page written in one language shows its interface in that language. The English home page
// keeps the visitor's saved or browser language, as before.
if (route && (route.kind === 'guide' || route.locale !== 'en')) initLocale(route.locale)
if (route && document.title !== route.title) document.title = route.title

const root = document.getElementById('root')!
// createRoot (not hydrateRoot) replaces the static markup: the saved theme, language and recent
// projects legitimately differ from the build-time render, so this avoids hydration mismatches.
if (isOverlayPath(location.pathname, import.meta.env.BASE_URL)) {
  // The OBS / pop-out caption overlay: just the captions, no app chrome.
  void import('./live/Overlay').then(({ Overlay }) =>
    createRoot(root).render(
      <StrictMode>
        <Overlay />
      </StrictMode>,
    ),
  )
} else if (route?.kind === 'live') {
  void import('./live/LivePage').then(({ LivePage }) =>
    createRoot(root).render(
      <StrictMode>
        <App page={<LivePage route={route} />} />
      </StrictMode>,
    ),
  )
} else if (route?.kind === 'guide') {
  // Guide text loads only on guide pages; the static HTML stays on screen until it arrives.
  void import('./seo/GuidePage').then(({ GuidePage }) =>
    createRoot(root).render(
      <StrictMode>
        <App page={<GuidePage route={route} />} />
      </StrictMode>,
    ),
  )
} else {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}
