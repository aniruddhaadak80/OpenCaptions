import {
  buildCutList,
  decodeToMono16k,
  detectSilences,
  invertRanges,
  loadEngine,
  markFillers,
  transcribeAudio,
  type EngineProgress,
  type ModelSize,
  type Transcript,
} from '../engine'
import { importTranscript } from '../captions/parse'
import { computePeaks, probeVideo } from '../lib/media'
import { getMedia, patchMedia, setMedia } from '../state/media'
import { loadStoredProject, saveMedia, saveProject } from '../state/persist'
import { loadSavedBrand } from '../state/brand'
import { createProject, type Project } from '../state/project'
import { getProject, loadProject, setUi, updateProject } from '../state/store'
import type { EditorWord } from '../timeline/edit'

/** Open a dropped / picked video as a new project. */
export async function openFile(file: File | Blob, name = (file as File).name ?? 'video.mp4'): Promise<Project> {
  const info = await probeVideo(file, name)
  const project = createProject(info)
  const kit = loadSavedBrand()
  if (kit) project.brand = kit
  const url = URL.createObjectURL(file)
  setMedia({ blob: file, url, samples: null, peaks: null })
  loadProject(project)
  setUi({ time: 0, playing: false, selectedWordId: null, editingWordId: null, panel: 'style', dialog: null })
  void saveProject(project)
  void saveMedia(project.id, file)
  void analyseAudio(file)
  return project
}

/** Re-open a project saved in IndexedDB. Returns false if it (or its media) is missing. */
export async function openStored(id: string): Promise<boolean> {
  const stored = await loadStoredProject(id)
  if (!stored || !stored.media) return false
  setMedia({ blob: stored.media, url: URL.createObjectURL(stored.media), samples: null, peaks: null })
  loadProject(stored.project)
  setUi({ time: 0, playing: false, selectedWordId: null, editingWordId: null, dialog: null })
  void analyseAudio(stored.media)
  return true
}

export function closeProject(): void {
  loadProject(null)
  setMedia(null)
  setUi({ time: 0, playing: false, dialog: null })
}

/** Decode audio once for the waveform and energy-based silence detection. */
async function analyseAudio(blob: Blob): Promise<void> {
  try {
    const samples = await decodeToMono16k(blob)
    if (getMedia()?.blob !== blob) return
    patchMedia({ samples, peaks: computePeaks(samples, 3000) })
  } catch {
    if (getMedia()?.blob === blob) patchMedia({ samples: new Float32Array(0), peaks: new Float32Array(0) })
  }
}

function applyTranscript(t: Transcript, opts: { autoCut?: boolean } = {}): void {
  const words: EditorWord[] = markFillers(t.words, t.language).map((w) => ({ ...w }))
  updateProject((p) => ({ ...p, words, meta: {}, language: t.language, autoCuts: [] }))
  if (opts.autoCut) applyAutoCut()
}

export async function runTranscription(
  opts: { model: ModelSize; language?: string; autoCut: boolean },
  onProgress: (p: EngineProgress) => void,
  signal?: AbortSignal,
): Promise<void> {
  const media = getMedia()
  if (!media) throw new Error('No video loaded')
  await loadEngine({ model: opts.model, onProgress })
  let samples = media.samples
  if (!samples) {
    onProgress({ stage: 'decode', progress: 0 })
    samples = await decodeToMono16k(media.blob, (p) => onProgress({ stage: 'decode', progress: p }))
    patchMedia({ samples, peaks: computePeaks(samples, 3000) })
  }
  if (!samples.length) throw new Error('This video has no audio track to transcribe')
  const t = await transcribeAudio(samples, { language: opts.language || undefined, onProgress, signal })
  onProgress({ stage: 'done', progress: 1 })
  applyTranscript(t, { autoCut: opts.autoCut })
}

/** Load an .srt / .vtt / .json caption file onto the current video. */
export async function importCaptionFile(file: File): Promise<void> {
  const p = getProject()
  const t = importTranscript(file.name, await file.text(), p?.media?.duration ?? 0)
  applyTranscript(t)
}

/** Load the bundled demo clip and its prebaked transcript (no model download). */
export async function openSample(base = import.meta.env.BASE_URL): Promise<void> {
  const [video, json] = await Promise.all([
    fetch(`${base}sample/sample.mp4`).then((r) => {
      if (!r.ok) throw new Error('Sample not found')
      return r.blob()
    }),
    fetch(`${base}sample/sample.json`).then((r) => r.text()),
  ])
  await openFile(new File([video], 'Ask not — sample.mp4', { type: 'video/mp4' }))
  applyTranscript(importTranscript('sample.json', json, 11), { autoCut: false })
  updateProject((p) => ({ ...p, name: 'Ask not (sample)' }), { undoable: false })
}

/** Recompute automatic cuts (silences + fillers) from the current settings. */
export function applyAutoCut(): void {
  const p = getProject()
  if (!p || !p.media || !p.words.length) return
  const s = p.cutSettings
  const transcript: Transcript = { language: p.language ?? 'en', words: p.words.filter((w) => !w.cut), durationSec: p.media.duration }
  const samples = getMedia()?.samples
  // Energy-based silences when audio is decoded, word gaps otherwise.
  const silences = samples && samples.length ? detectSilences(samples, { minGapSec: s.minGapSec, padSec: s.padSec }) : undefined
  const kept = buildCutList(transcript, {
    removeSilences: s.silences,
    removeFillers: s.fillers,
    minGapSec: s.minGapSec,
    padSec: s.padSec,
    silences: silences ? mergeSilences(silences, transcript) : undefined,
  })
  updateProject((pp) => ({ ...pp, autoCuts: invertRanges(kept, p.media!.duration) }))
}

/** Only cut energy-silences that also contain no transcribed word (avoids clipping quiet speech). */
function mergeSilences(silences: { start: number; end: number }[], t: Transcript) {
  return silences.filter((r) => !t.words.some((w) => w.start < r.end - 0.05 && w.end > r.start + 0.05))
}

export function clearCuts(): void {
  updateProject((p) => ({ ...p, autoCuts: [], words: p.words.map((w) => (w.cut ? { ...w, cut: false } : w)) }))
}
