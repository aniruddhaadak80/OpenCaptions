import { createStore as createIdb, del, get, set } from 'idb-keyval'
import type { Project } from './project'
import { projectStore } from './store'

const db = typeof indexedDB !== 'undefined' ? createIdb('opencaptions', 'kv') : undefined

export interface ProjectSummary {
  id: string
  name: string
  updatedAt: number
  duration: number
  styleId: string
  words: number
}

const INDEX_KEY = 'projects'

export async function listProjects(): Promise<ProjectSummary[]> {
  if (!db) return []
  return ((await get<ProjectSummary[]>(INDEX_KEY, db)) ?? []).sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function saveProject(p: Project): Promise<void> {
  if (!db) return
  await set(`project:${p.id}`, p, db)
  const index = (await get<ProjectSummary[]>(INDEX_KEY, db)) ?? []
  const summary: ProjectSummary = {
    id: p.id,
    name: p.name,
    updatedAt: p.updatedAt,
    duration: p.media?.duration ?? 0,
    styleId: p.styleId,
    words: p.words.length,
  }
  await set(INDEX_KEY, [summary, ...index.filter((s) => s.id !== p.id)].slice(0, 30), db)
}

export async function loadStoredProject(id: string): Promise<{ project: Project; media: Blob | null } | null> {
  if (!db) return null
  const project = await get<Project>(`project:${id}`, db)
  if (!project) return null
  const media = (await get<Blob>(`media:${id}`, db)) ?? null
  return { project, media }
}

export async function saveMedia(id: string, blob: Blob): Promise<void> {
  if (!db) return
  try {
    await set(`media:${id}`, blob, db)
  } catch (err) {
    // Quota exceeded: the project still saves, the video just has to be re-dropped.
    console.warn('[opencaptions] could not store media', err)
  }
}

export async function deleteProject(id: string): Promise<void> {
  if (!db) return
  await del(`project:${id}`, db)
  await del(`media:${id}`, db)
  const index = (await get<ProjectSummary[]>(INDEX_KEY, db)) ?? []
  await set(INDEX_KEY, index.filter((s) => s.id !== id), db)
}

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error'
let status: SaveStatus = 'idle'
const statusListeners = new Set<(s: SaveStatus) => void>()
export function onSaveStatus(fn: (s: SaveStatus) => void): () => void {
  statusListeners.add(fn)
  fn(status)
  return () => {
    statusListeners.delete(fn)
  }
}
function setStatus(s: SaveStatus) {
  status = s
  statusListeners.forEach((f) => f(s))
}

/** Debounced autosave of the open project to IndexedDB. Returns an unsubscribe. */
export function startAutosave(delay = 700): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let last: Project | null = projectStore.get().project
  const unsub = projectStore.subscribe(() => {
    const p = projectStore.get().project
    if (!p || p === last) return
    last = p
    clearTimeout(timer)
    setStatus('saving')
    timer = setTimeout(() => {
      saveProject(p)
        .then(() => setStatus('saved'))
        .catch(() => setStatus('error'))
    }, delay)
  })
  return () => {
    clearTimeout(timer)
    unsub()
  }
}
