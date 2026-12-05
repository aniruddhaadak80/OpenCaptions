// Styles stay in the entry, so the built HTML links them as render-blocking stylesheets and the
// prerendered page never flashes unstyled.
import './styles/ui-fonts'
import './styles/index.css'

// The app (React, the page's components, hydration) is fetched right after the first paint. The
// prerendered HTML already is the page; on a slow phone connection the script no longer competes
// with the stylesheet and fonts the first screen needs, so the hero text paints sooner
// (mobile LCP, #22). A hidden tab gets no animation frames, hence the timer as well.
let started = false
function start() {
  if (started) return
  started = true
  void import('./boot')
}
requestAnimationFrame(() => setTimeout(start, 0))
setTimeout(start, 250)
