/**
 * The Bengali / Devanagari @font-face rules (src/styles/indic-fonts.css) as their own stylesheet.
 *
 * Pages written in Bengali or Hindi get it in their <head> at build time (scripts/prerender.mjs),
 * so their text paints in the right face. Every other page adds it once the page has settled
 * (first scroll or tap, or idle a few seconds after load): a few native language names on the English page ("বাংলা", "हिन्दी") then show in a system
 * face for a moment instead of pulling ~300 KB of fonts in ahead of the first paint (mobile LCP,
 * #22). The editor imports the same rules with its caption fonts (src/captions/fonts.ts).
 */
import href from '../styles/indic-fonts.css?url'
import { afterSettle } from './after-settle'

export const INDIC_FONTS_HREF = href

let added: Promise<void> | null = null

/** Add the stylesheet unless it is already in the document. Resolves once it has loaded (or failed). */
export function loadIndicFontCss(): Promise<void> {
  if (added) return added
  if (typeof document === 'undefined') return Promise.resolve()
  const existing = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].find((l) =>
    l.href.endsWith(href.replace(/^\.?\/?/, '')),
  )
  if (existing) return (added = Promise.resolve())
  added = new Promise<void>((resolve) => {
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = href
    link.addEventListener('load', () => resolve(), { once: true })
    link.addEventListener('error', () => resolve(), { once: true })
    document.head.append(link)
  })
  return added
}

/** Add the stylesheet once the page has settled (first scroll or tap, or idle after load). */
export function loadIndicFontCssWhenIdle(): void {
  afterSettle(() => void loadIndicFontCss())
}
