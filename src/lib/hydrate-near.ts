/**
 * Hydrate a prerendered landing section only when it comes near the viewport.
 *
 * Each below-the-fold section is a React.lazy component inside its own Suspense boundary. While
 * its module promise is pending, React leaves the server markup on screen as it is (readable,
 * links and <details> work, it just isn't wired to React yet). So holding the import until the
 * section is about to scroll into view spreads hydration over the visit instead of running all of
 * it right after load, which is what blocked a phone's main thread (mobile TBT, #22).
 *
 * Only while hydrating prerendered HTML: on a client render (no static markup, or a saved
 * language that differs from the page's) every section loads straight away.
 */
let hydrating = false
const waiting = new Set<() => void>()

/** Called by src/boot.tsx just before hydrateRoot. */
export function markHydrating(): void {
  hydrating = true
}

export function whenNear(name: string, margin = '600px 0px'): Promise<void> {
  if (!hydrating || typeof document === 'undefined' || typeof IntersectionObserver === 'undefined') return Promise.resolve()
  const el = document.querySelector(`[data-island="${name}"]`)
  if (!el || !el.firstElementChild) return Promise.resolve()
  return new Promise((resolve) => {
    const done = () => {
      io.disconnect()
      waiting.delete(done)
      resolve()
    }
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && done(), { rootMargin: margin })
    waiting.add(done)
    io.observe(el)
  })
}

/**
 * Load every section still waiting. The landing calls it when it unmounts (a video was opened):
 * the markup those waits watch is gone, and the next landing render needs the sections at once.
 */
export function releaseIslands(): void {
  hydrating = false
  for (const done of [...waiting]) done()
}
