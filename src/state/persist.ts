import { createStore as createIdb, del, get, keys, set } from 'idb-keyval'
import type { Project } from './project'
import { projectStore } from './store'
import { restoreStoredProject, sanitizeSummaries } from './restore'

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

/** Stored values are checked before use: only real Blobs are treated as media. */
const asBlob = (v: unknown): Blob | null => (v instanceof Blob ? v : null)

export async function listProjects(): Promise<ProjectSummary[]> {
  if (!db) return []
  return sanitizeSummaries(await get<unknown>(INDEX_KEY, db)).sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function saveProject(p: Project): Promise<void> {
  if (!db) return
  await set(`project:${p.id}`, p, db)
  const index = sanitizeSummaries(await get<unknown>(INDEX_KEY, db))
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
  const project = await restoreStoredProject(await get<unknown>(`project:${id}`, db))
  if (!project || project.id !== id) return null
  const media = await get<unknown>(`media:${id}`, db)
  return { project, media: media instanceof Blob ? media : null }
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

/** Uploaded background-music file for a project (Audio panel). */
const musicMem = new Map<string, Blob>()
export async function saveMusic(id: string, blob: Blob): Promise<void> {
  musicMem.set(id, blob)
  if (!db) return
  try {
    await set(`music:${id}`, blob, db)
  } catch (err) {
    console.warn('[opencaptions] could not store music', err)
  }
}

export async function loadMusic(id: string): Promise<Blob | null> {
  const m = musicMem.get(id)
  if (m) return m
  if (!db) return null
  const b = asBlob(await get<unknown>(`music:${id}`, db))
  if (b) musicMem.set(id, b)
  return b
}

/** Synthesized dub lines for a project (Dub panel): one clip per segment id, tagged with the dub's audioKey. */
export interface StoredDub {
  key: string
  sampleRate: number
  clips: Record<string, Float32Array>
}
const dubMem = new Map<string, StoredDub>()
export async function saveDubAudio(id: string, dub: StoredDub): Promise<void> {
  dubMem.set(id, dub)
  if (!db) return
  try {
    await set(`dub:${id}`, dub, db)
  } catch (err) {
    console.warn('[opencaptions] could not store the dub audio', err)
  }
}

export async function loadDubAudio(id: string, key: string): Promise<StoredDub | null> {
  const m = dubMem.get(id)
  if (m?.key === key) return m
  if (!db) return null
  const d = (await get<StoredDub>(`dub:${id}`, db)) ?? null
  if (!d || d.key !== key) return null
  dubMem.set(id, d)
  return d
}

export async function deleteProject(id: string): Promise<void> {
  if (!db) return
  await del(`project:${id}`, db)
  await del(`media:${id}`, db)
  await del(`thumb:${id}`, db)
  await del(`music:${id}`, db)
  await del(`dub:${id}`, db)
  dubMem.delete(id)
  await deleteAssets(id)
  const index = sanitizeSummaries(await get<unknown>(INDEX_KEY, db))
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

let flushPending: (() => void) | null = null

/** Save a pending autosave right away (e.g. when leaving the editor). */
export function flushAutosave(): void {
  flushPending?.()
}

/** Debounced autosave of the open project to IndexedDB. Returns an unsubscribe. */
export function startAutosave(delay = 700): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let last: Project | null = projectStore.get().project
  let pending: Project | null = null
  const save = () => {
    clearTimeout(timer)
    const p = pending
    pending = null
    if (!p) return
    saveProject(p)
      .then(() => setStatus('saved'))
      .catch(() => setStatus('error'))
  }
  flushPending = save
  const unsub = projectStore.subscribe(() => {
    const p = projectStore.get().project
    if (!p || p === last) return
    last = p
    pending = p
    clearTimeout(timer)
    setStatus('saving')
    timer = setTimeout(save, delay)
  })
  return () => {
    clearTimeout(timer)
    if (flushPending === save) flushPending = null
    unsub()
  }
}

// ── project dashboard helpers ──────────────────────────────────────────

/** Rename a stored project without opening it. */
export async function renameStoredProject(id: string, name: string): Promise<void> {
  if (!db) return
  const p = await restoreStoredProject(await get<unknown>(`project:${id}`, db))
  if (!p) return
  await saveProject({ ...p, name, updatedAt: Date.now() })
}

/** Copy a stored project (and its video and thumbnail) under a new id. Returns the new summary id. */
export async function duplicateStoredProject(id: string, newId: string, name: string): Promise<string | null> {
  if (!db) return null
  const p = await restoreStoredProject(await get<unknown>(`project:${id}`, db))
  if (!p) return null
  const now = Date.now()
  const [media, thumb] = await Promise.all([get<Blob>(`media:${id}`, db), get<Blob>(`thumb:${id}`, db)])
  if (media) await saveMedia(newId, media)
  if (thumb) await set(`thumb:${newId}`, thumb, db)
  const music = await get<Blob>(`music:${id}`, db)
  if (music) await saveMusic(newId, music)
  const dub = await get<StoredDub>(`dub:${id}`, db)
  if (dub) await saveDubAudio(newId, dub)
  for (const a of [...(p.broll?.assets ?? []), ...(p.speakers?.multicam?.camB ? [{ id: p.speakers.multicam.camB.assetId }] : [])]) {
    const b = await get<Blob>(`asset:${id}:${a.id}`, db)
    if (b) await saveAsset(newId, a.id, b)
  }
  await saveProject({ ...structuredClone(p), id: newId, name, createdAt: now, updatedAt: now })
  return newId
}

export async function loadStoredMedia(id: string): Promise<Blob | null> {
  if (!db) return null
  return asBlob(await get<unknown>(`media:${id}`, db))
}

export async function getThumb(id: string): Promise<Blob | null> {
  if (!db) return null
  return asBlob(await get<unknown>(`thumb:${id}`, db))
}

export async function saveThumb(id: string, blob: Blob): Promise<void> {
  if (!db) return
  try {
    await set(`thumb:${id}`, blob, db)
  } catch {
    /* quota: thumbnails are a nicety */
  }
}

// ── B-roll media ────────────────────────────────────────────────────

export async function saveAsset(projectId: string, assetId: string, blob: Blob): Promise<void> {
  if (!db) return
  try {
    await set(`asset:${projectId}:${assetId}`, blob, db)
  } catch (err) {
    console.warn('[opencaptions] could not store B-roll media', err)
  }
}

export async function loadAssets(projectId: string, ids: readonly string[]): Promise<Record<string, Blob>> {
  const out: Record<string, Blob> = {}
  if (!db) return out
  for (const id of ids) {
    const b = await get<unknown>(`asset:${projectId}:${id}`, db)
    // defineProperty: an asset id of "__proto__" from a stored project stays an own key.
    if (b instanceof Blob) Object.defineProperty(out, id, { value: b, enumerable: true, writable: true, configurable: true })
  }
  return out
}

async function deleteAssets(projectId: string): Promise<void> {
  if (!db) return
  const prefix = `asset:${projectId}:`
  for (const k of await keys(db)) if (typeof k === 'string' && k.startsWith(prefix)) await del(k, db)
}
