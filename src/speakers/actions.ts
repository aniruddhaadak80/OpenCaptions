import { decodeToMono16k } from '../engine/audio'
import { t } from '../i18n'
import { probeVideo } from '../lib/media'
import { getMedia, patchMedia } from '../state/media'
import { saveAsset } from '../state/persist'
import type { EditorWord } from '../timeline/edit'
import { getProject, updateProject } from '../state/store'
import { getAssetBlob, setAssetBlob } from '../broll/assets'
import { renameSpeakerEverywhere } from './rename'
import { diarizeInWorker, syncInWorker } from './client'
import { assignSeats } from './seats'
import { assignWords, cleanIslands } from './segments'
import { DEFAULT_MULTICAM, speakerNames, speakersOf, type DiarizeEngine, type MulticamSettings, type SpeakerProfile, type SpeakerSettings } from './types'

type Patch<T> = Partial<T> | ((cur: T) => Partial<T>)

/** Patch the project's speaker settings (one undo step; drags coalesce by `key`). */
export function setSpeakers(patch: Patch<SpeakerSettings>, key?: string): void {
  updateProject(
    (p) => {
      const cur = speakersOf(p)
      return { ...p, speakers: { ...cur, ...(typeof patch === 'function' ? patch(cur) : patch) } }
    },
    key ? { key } : {},
  )
}

export function setMulticam(patch: Patch<MulticamSettings>, key?: string): void {
  setSpeakers((s) => ({ multicam: { ...s.multicam, ...(typeof patch === 'function' ? patch(s.multicam) : patch) } }), key)
}

export function setSpeakerProfile(name: string, patch: Partial<SpeakerProfile>, key?: string): void {
  setSpeakers((s) => ({ profiles: { ...s.profiles, [name]: { ...s.profiles[name], ...patch } } }), key)
}

export function renameSpeakerAction(from: string, to: string): void {
  updateProject((p) => renameSpeakerEverywhere(p, from, to))
}

/** Give a run of words to another speaker (manual fix of a diarization mistake). */
export function setWordsSpeaker(ids: ReadonlySet<string>, name: string): void {
  updateProject((p) => ({ ...p, words: p.words.map((w) => (ids.has(w.id) ? { ...w, speaker: name } : w)) }))
}

/** Remove every speaker label (and per-speaker looks). */
export function clearSpeakers(): void {
  updateProject((p) => ({
    ...p,
    words: p.words.map((w): EditorWord => {
      if (!w.speaker) return w
      const { speaker: _drop, ...rest } = w
      void _drop
      return rest
    }),
    speakers: { ...speakersOf(p), profiles: {}, multicam: { ...speakersOf(p).multicam, enabled: false } },
  }))
}

async function monoSamples(onProgress?: (p: number) => void): Promise<Float32Array> {
  const media = getMedia()
  if (!media) throw new Error('No video loaded')
  if (media.samples?.length) return media.samples
  const samples = await decodeToMono16k(media.blob, onProgress)
  patchMedia({ samples })
  return samples
}

export interface DiarizeSummary {
  speakers: number
}

/**
 * Detect who speaks when (in the speaker worker) and label every word. Names are "Speaker 1",
 * "Speaker 2", ... in order of appearance, in the interface language.
 */
export async function detectSpeakers(opts: { engine: DiarizeEngine; numSpeakers?: number; onProgress?: (stage: string, p: number) => void; signal?: AbortSignal }): Promise<DiarizeSummary> {
  const p = getProject()
  if (!p?.media) throw new Error('No video loaded')
  if (!p.words.length) throw new Error(t('ai.needWords'))
  const samples = await monoSamples((x) => opts.onProgress?.('decode', x))
  const res = await diarizeInWorker(samples, { engine: opts.engine, numSpeakers: opts.numSpeakers, onProgress: opts.onProgress, signal: opts.signal })
  const cur = getProject()
  if (!cur || cur.id !== p.id) throw new DOMException('Project changed', 'AbortError')
  const labels = cleanIslands(assignWords(cur.words, res.segments), cur.words)
  const nameOf = (i: number) => t('speakers.defaultName', { n: i + 1 })
  updateProject((pp) => {
    const words: EditorWord[] = pp.words.map((w, i) => {
      const l = labels[i]
      if (l == null) {
        if (!w.speaker) return w
        const { speaker: _drop, ...rest } = w
        void _drop
        return rest
      }
      return { ...w, speaker: nameOf(l) }
    })
    const s = speakersOf(pp)
    const names = new Set(speakerNames(words))
    const profiles = Object.fromEntries(Object.entries(s.profiles).filter(([k]) => names.has(k)))
    return { ...pp, words, speakers: { ...s, profiles } }
  })
  return { speakers: new Set(labels.filter((l) => l != null)).size }
}

// ── multicam: seats in a wide shot ───────────────────────────────────

/** Find the people in a wide shot and match each speaker to a seat; turns multicam on. */
export async function findSeats(onProgress: (p: number) => void, signal?: AbortSignal): Promise<{ seats: number }> {
  const p = getProject()
  const media = getMedia()
  if (!p?.media || !media) throw new Error('No video loaded')
  const { analyzeSeats } = await import('./analyze-seats')
  const a = await analyzeSeats(media.blob, p.media.duration, { onProgress, signal })
  updateProject((pp) => {
    const names = speakerNames(pp.words)
    const activity = names.map((n) => a.times.map((tt) => (pp.words.some((w) => w.speaker === n && w.start <= tt + 0.12 && w.end >= tt) ? 1 : 0)))
    const seatFor = assignSeats(activity, a.motion)
    const s = speakersOf(pp)
    const profiles = { ...s.profiles }
    names.forEach((n, i) => (profiles[n] = { ...profiles[n], seat: seatFor[i] }))
    return {
      ...pp,
      // Multicam crops into the wide shot, so the output needs a portrait (or square) frame.
      reframe: pp.media && pp.media.width > pp.media.height && pp.reframe.aspect === 'original' ? { ...pp.reframe, aspect: '9:16', fit: 'fill' } : { ...pp.reframe, fit: 'fill' },
      speakers: { ...s, profiles, multicam: { ...s.multicam, seats: a.seats, enabled: a.seats.length > 0 || !!s.multicam.camB } },
    }
  })
  return { seats: a.seats.length }
}

// ── multicam: second camera ──────────────────────────────────────────

export function camAssetId(): string {
  return `camb-${typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : Date.now().toString(36)}`
}

/**
 * Add a second camera angle: probe it, sync it to the main audio by cross-correlation (in the
 * worker), store the file with the project and switch multicam on.
 */
export async function addSecondCamera(file: File, opts: { onProgress?: (stage: string, p: number) => void; signal?: AbortSignal } = {}): Promise<{ offset: number; confidence: number }> {
  const p = getProject()
  if (!p?.media) throw new Error('No video loaded')
  const info = await probeVideo(file, file.name)
  if (!info.width || !info.height) throw new Error(t('speakers.cam.notVideo'))
  const main = await monoSamples((x) => opts.onProgress?.('decode', x * 0.5))
  const camB = await decodeToMono16k(file, (x) => opts.onProgress?.('decode', 0.5 + x * 0.5))
  opts.onProgress?.('sync', 0.2)
  const sync = await syncInWorker(main, camB, { maxOffset: Math.min(600, Math.max(30, Math.max(p.media.duration, info.duration))), signal: opts.signal })
  const assetId = camAssetId()
  setAssetBlob(assetId, file)
  await saveAsset(p.id, assetId, file)
  setMulticam({ enabled: true, camB: { assetId, name: file.name, width: info.width, height: info.height, duration: info.duration, offset: sync.offset, confidence: sync.confidence } })
  return sync
}

export function removeSecondCamera(): void {
  setMulticam((m) => ({ camB: null, enabled: m.seats.length > 0 && m.enabled }))
}

/** Nudge the camera-B offset by hand (milliseconds matter for lip sync). */
export function nudgeCamOffset(delta: number): void {
  setMulticam((m) => (m.camB ? { camB: { ...m.camB, offset: Math.round((m.camB.offset + delta) * 1000) / 1000 } } : {}), 'cam-offset')
}


export function hasCamBlob(): boolean {
  const id = getProject()?.speakers?.multicam?.camB?.assetId
  return !!id && !!getAssetBlob(id)
}

export { DEFAULT_MULTICAM }
