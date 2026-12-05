/**
 * Run `cb` once the page has settled: on the visitor's first scroll, tap or key press, or a few
 * seconds after load when the main thread is idle, whichever comes first. For work the first
 * screen never needs (caption fonts for the style samples, Indic faces for a few native language
 * names), so it stays off the critical path that decides the mobile LCP (#22).
 */
export function afterSettle(cb: () => void, delayMs = 3000): void {
  if (typeof window === 'undefined') return
  let done = false
  const events = ['scroll', 'pointerdown', 'keydown', 'touchstart'] as const
  const run = () => {
    if (done) return
    done = true
    events.forEach((e) => window.removeEventListener(e, run, true))
    cb()
  }
  events.forEach((e) => window.addEventListener(e, run, { capture: true, passive: true, once: true }))
  const idle = (window as { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => number }).requestIdleCallback
  const later = () => setTimeout(() => (idle ? idle(run, { timeout: 2000 }) : run()), delayMs)
  if (document.readyState === 'complete') later()
  else window.addEventListener('load', later, { once: true })
}
