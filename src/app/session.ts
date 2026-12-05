import { flushAutosave } from '../state/persist'
import { projectStore } from '../state/store'

/**
 * Crash / reload recovery. While a project is open its id sits in localStorage; closing it from
 * the editor clears the mark. If the tab crashes, is killed or reloads, the mark survives and the
 * landing page offers to reopen that project (autosave has kept it in IndexedDB).
 */
const KEY = 'oc:session'

export interface SessionMark {
  id: string
  name: string
  at: number
}

function write(mark: SessionMark | null): void {
  try {
    if (mark) localStorage.setItem(KEY, JSON.stringify(mark))
    else localStorage.removeItem(KEY)
  } catch {
    /* private mode / storage full: recovery is best effort */
  }
}

export function readSessionMark(): SessionMark | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const m = JSON.parse(raw) as Partial<SessionMark>
    if (typeof m?.id !== 'string' || typeof m.name !== 'string' || typeof m.at !== 'number') return null
    return { id: m.id, name: m.name.slice(0, 300), at: m.at }
  } catch {
    return null
  }
}

export function clearSessionMark(): void {
  write(null)
}

/** Track the open project and save it when the page is hidden. Returns an unsubscribe. */
export function startSessionTracking(): () => void {
  let lastId: string | null = null
  let lastName = ''
  const sync = () => {
    const p = projectStore.get().project
    if (!p) {
      // Closed from inside the app: nothing to restore. (A crash never runs this.)
      if (lastId) write(null)
      lastId = null
      return
    }
    if (p.id === lastId && p.name === lastName) return
    lastId = p.id
    lastName = p.name
    write({ id: p.id, name: p.name, at: Date.now() })
  }
  const unsub = projectStore.subscribe(sync)
  sync()
  const hide = () => {
    if (document.visibilityState === 'hidden') flushAutosave()
  }
  const pagehide = () => flushAutosave()
  document.addEventListener('visibilitychange', hide)
  window.addEventListener('pagehide', pagehide)
  return () => {
    unsub()
    document.removeEventListener('visibilitychange', hide)
    window.removeEventListener('pagehide', pagehide)
  }
}
