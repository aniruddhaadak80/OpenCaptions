/**
 * Resumable transcription: after every finished chunk the words so far are saved, so a long
 * transcription that was cancelled, crashed or interrupted by a reload picks up where it stopped.
 * The browser store is IndexedDB (idb-keyval); tests and Node use the in-memory store.
 */
import type { Chunk } from './chunks'
import type { Word } from './types'

export interface TranscriptCheckpoint {
  v: 1
  key: string
  language: string
  /** The chunk plan the words belong to; a different plan (other audio) never resumes. */
  plan: Chunk[]
  /** Chunks finished, in order. */
  done: number
  /** Merged words of chunks [0, done). */
  words: Word[]
  /** Wall-clock seconds spent on the finished chunks (for the time-left estimate). */
  elapsedSec: number
  updatedAt: number
}

export interface CheckpointStore {
  load(key: string): Promise<TranscriptCheckpoint | undefined>
  save(cp: TranscriptCheckpoint): Promise<void>
  clear(key: string): Promise<void>
}

/** Identity of one transcription job: same media, model and language request. */
export function checkpointKey(parts: { media: string; model: string; language?: string; durationSec: number }): string {
  return [parts.media, parts.model, parts.language || 'auto', Math.round(parts.durationSec * 10) / 10].join('|')
}

/** Cheap fingerprint of a media file without reading it all: size, type, name, mtime and a 64 kB sample hash. */
export async function mediaFingerprint(blob: Blob): Promise<string> {
  const f = blob as Partial<File>
  const head = new Uint8Array(await blob.slice(0, 65536).arrayBuffer())
  let h = 2166136261
  for (let i = 0; i < head.length; i++) h = Math.imul(h ^ head[i], 16777619)
  return [blob.size, blob.type, f.name ?? '', f.lastModified ?? 0, (h >>> 0).toString(36)].join(':')
}

/** True when a stored checkpoint belongs to this exact chunk plan. */
export function matchesPlan(cp: TranscriptCheckpoint | undefined, key: string, plan: readonly Chunk[]): cp is TranscriptCheckpoint {
  if (!cp || cp.v !== 1 || cp.key !== key || !Array.isArray(cp.words) || !Array.isArray(cp.plan)) return false
  if (cp.plan.length !== plan.length || cp.done < 1 || cp.done >= plan.length) return false
  return cp.plan.every((c, i) => Math.abs(c.start - plan[i].start) < 1e-3 && Math.abs(c.end - plan[i].end) < 1e-3)
}

export function memoryCheckpointStore(): CheckpointStore {
  const m = new Map<string, TranscriptCheckpoint>()
  return {
    load: async (key) => structuredClone(m.get(key)),
    save: async (cp) => void m.set(cp.key, structuredClone(cp)),
    clear: async (key) => void m.delete(key),
  }
}

let idb: Promise<CheckpointStore> | null = null

/** IndexedDB-backed store (one entry per job; only the newest few are kept). */
export function idbCheckpointStore(): Promise<CheckpointStore> {
  idb ??= import('idb-keyval').then(({ createStore, del, entries, get, set }) => {
    const store = createStore('opencaptions-resume', 'transcripts')
    const KEEP = 3
    return {
      load: (key) => get<TranscriptCheckpoint>(key, store).catch(() => undefined),
      async save(cp) {
        await set(cp.key, cp, store)
        // Drop stale jobs so abandoned long transcripts do not pile up.
        const all = await entries<string, TranscriptCheckpoint>(store)
        const old = all.sort((a, b) => (b[1]?.updatedAt ?? 0) - (a[1]?.updatedAt ?? 0)).slice(KEEP)
        await Promise.all(old.map(([k]) => del(k, store)))
      },
      clear: (key) => del(key, store).catch(() => undefined),
    }
  })
  return idb
}
