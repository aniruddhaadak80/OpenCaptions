import { lazy, Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { replayEarlyInput } from '../lib/early-input'
import { Landing } from '../components/Landing'
import { startAutosave } from '../state/persist'
import { startSessionTracking } from './session'
import { useHasProject } from '../state/store'

// The editor (and the caption fonts, engine and panels it pulls in) loads only once a video is
// open, so the landing and guide pages download just what they show. The chunk is fetched on the
// visitor's first interaction (a tap, key or file drag), so opening a video stays instant without
// costing anything to visitors who only read the page.
const loadEditor = () => import('../components/Editor')
const Editor = lazy(() => loadEditor().then((m) => ({ default: m.Editor })))
// App chrome that is not part of the prerendered page: mounted after hydration.
const Chrome = lazy(() => import('./Chrome'))

// `mounted`: false while hydrating (server snapshot), true on the client afterwards.
const noopSubscribe = () => () => undefined
const clientSnapshot = () => true
const serverSnapshot = () => false

/** Warm the editor chunk without blocking the first paint or input. */
function prefetchEditor(): void {
  void loadEditor().catch(() => undefined)
}

/** `page` replaces the landing on the guide pages; opening a video shows the editor either way. */
export function App({ page }: { page?: ReactNode } = {}) {
  const hasProject = useHasProject()
  // false while hydrating, so the first render matches the prerendered HTML exactly.
  const mounted = useSyncExternalStore(noopSubscribe, clientSnapshot, serverSnapshot)
  useEffect(() => {
    // Marks the page as interactive (tests wait for it instead of guessing).
    document.documentElement.dataset.ocReady = '1'
    // A button pressed before the app had started (src/main.tsx) is pressed again now.
    replayEarlyInput()
    const stop = startAutosave()
    const events = ['pointerdown', 'keydown', 'dragenter', 'touchstart'] as const
    const warm = () => {
      events.forEach((e) => window.removeEventListener(e, warm, true))
      prefetchEditor()
    }
    events.forEach((e) => window.addEventListener(e, warm, { capture: true, passive: true }))
    return () => {
      stop()
      events.forEach((e) => window.removeEventListener(e, warm, true))
    }
  }, [])
  useEffect(() => startSessionTracking(), [])
  // Each view starts at the top (opening a project from far down the landing page).
  // The same element every render: when `mounted` flips right after hydration (to add the
  // overlays), React skips re-rendering the whole page instead of redoing it in one long task.
  const landing = useMemo(() => page ?? <Landing />, [page])
  const first = useRef(true)
  const [switched, setSwitched] = useState(false)
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    setSwitched(true)
    window.scrollTo(0, 0)
  }, [hasProject])
  return (
    <>
      {/* Cross-fade between landing and editor, but never delay the first paint. */}
      <div key={hasProject ? 'editor' : 'landing'} className={switched ? 'animate-fade' : undefined}>
        {hasProject ? (
          <Suspense fallback={<EditorLoading />}>
            <Editor />
          </Suspense>
        ) : (
          landing
        )}
      </div>
      {mounted && (
        <Suspense fallback={null}>
          <Chrome />
        </Suspense>
      )}
    </>
  )
}

function EditorLoading() {
  return <div className="min-h-dvh bg-bg" role="status" aria-busy="true" data-testid="editor-loading" />
}
