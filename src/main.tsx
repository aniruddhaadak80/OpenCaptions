// Styles stay in the entry, so the built HTML links them as render-blocking stylesheets and the
// prerendered page never flashes unstyled.
import './styles/ui-fonts'
import './styles/index.css'
import { recordEarlyInput } from './lib/early-input'

// The app (React, the page's components, hydration) is fetched once the first contentful paint
// is on screen. The prerendered HTML already is the page; on a slow phone connection the script
// no longer competes with the stylesheet and fonts the first screen needs, so the hero text
// paints sooner (mobile LCP, #22). Browsers without paint timing, and hidden tabs (no paint),
// start on the timer instead.
let started = false
function start() {
  if (started) return
  started = true
  void import('./boot')
}
// A press, key or file pick before then starts the app at once and is replayed after hydration.
recordEarlyInput(start)
try {
  const po = new PerformanceObserver((list) => {
    if (list.getEntries().some((e) => e.name === 'first-contentful-paint')) {
      po.disconnect()
      setTimeout(start, 0)
    }
  })
  po.observe({ type: 'paint', buffered: true })
} catch {
  // No paint timing: the timer below starts the app.
}
setTimeout(start, 600)
