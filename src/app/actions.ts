import { assertTextFileSize } from '../lib/limits'
import {
  buildCutList,
  decodeToMono16k,
  detectSilences,
  guardEdgeGaps,
  invertRanges,
  isHinglishModel,
  mergeRanges,
  loadEngine,
  markFillers,
  transcribeAudio,
  type EngineProgress,
  type ModelSize,
  type TimeRange,
  type Transcript,
  SAMPLE_RATE,
} from '../engine'
import { checkpointKey, idbCheckpointStore, mediaFingerprint } from '../engine/resume'
import { importTranscript } from '../captions/parse'
import { getVideo } from './player'
import { computePeaks, probeVideo } from '../lib/media'
import { getMedia, patchMedia, setMedia } from '../state/media'
import { flushAutosave, loadAssets, loadStoredProject, saveMedia, saveProject } from '../state/persist'
import { clearAssetBlobs, setAssetBlobs } from '../broll/assets'
import { loadSavedBrand } from '../state/brand'
import { createProject, type Project } from '../state/project'
import { getProject, loadProject, setUi, updateProject } from '../state/store'
import type { EditorWord } from '../timeline/edit'
import { scriptSettingsOf, type ScriptMode } from '../translit'

/** Open a dropped / picked video as a new project. */
export async function openFile(file: File | Blob, name = (file as File).name ?? 'video.mp4'): Promise<Project> {
  const info = await probeVideo(file, name)
  // Audio-only containers load metadata fine but have no frames to caption.
  if (!info.width || !info.height) throw new Error('This file could not be read as video. Try MP4 (H.264) or WebM.')
  const project = createProject(info)
  const kit = loadSavedBrand()
  if (kit) project.brand = kit
  const url = URL.createObjectURL(file)
  setMedia({ blob: file, url, samples: null, peaks: null })
  clearAssetBlobs()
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
  // B-roll media and the multicam second camera share the asset store.
  const camB = stored.project.speakers?.multicam?.camB?.assetId
  setAssetBlobs(await loadAssets(stored.project.id, [...(stored.project.broll?.assets ?? []).map((a) => a.id), ...(camB ? [camB] : [])]))
  loadProject(stored.project)
  setUi({ time: 0, playing: false, selectedWordId: null, editingWordId: null, dialog: null })
  void analyseAudio(stored.media)
  return true
}

export function closeProject(): void {
  flushAutosave()
  loadProject(null)
  setMedia(null)
  clearAssetBlobs()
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

function applyTranscript(t: Transcript, opts: { autoCut?: boolean; script?: ScriptMode } = {}): void {
  const words: EditorWord[] = markFillers(t.words, t.language).map((w) => ({ ...w }))
  updateProject((p) => ({
    ...p,
    words,
    meta: {},
    language: t.language,
    autoCuts: [],
    ...(opts.script ? { captionScript: { ...scriptSettingsOf(p), mode: opts.script } } : {}),
  }))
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
  // The Hinglish model always writes Roman Hindi: transcribe as Hindi and switch captions to Roman.
  const hinglish = isHinglishModel(opts.model)
  // Long videos save their progress after every chunk: a cancelled or crashed run resumes.
  const resume = await resumeFor(media.blob, opts, samples.length / SAMPLE_RATE)
  const t = await transcribeAudio(samples, { language: hinglish ? 'hi' : opts.language || undefined, onProgress, signal, resume })
  onProgress({ stage: 'done', progress: 1 })
  applyTranscript(t, { autoCut: opts.autoCut, script: hinglish ? 'roman' : undefined })
}

async function resumeFor(blob: Blob, opts: { model: ModelSize; language?: string }, durationSec: number) {
  if (typeof indexedDB === 'undefined') return undefined
  try {
    const [store, media] = await Promise.all([idbCheckpointStore(), mediaFingerprint(blob)])
    return { store, key: checkpointKey({ media, model: opts.model, language: opts.language, durationSec }) }
  } catch {
    return undefined
  }
}

/** Load an .srt / .vtt / .json caption file onto the current video. */
export async function importCaptionFile(file: File): Promise<void> {
  const p = getProject()
  assertTextFileSize(file)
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
  const transcript = importTranscript('sample.json', json, 11)
  applyTranscript(transcript, { autoCut: false })
  updateProject((p) => ({ ...p, name: 'Ask not (sample)' }), { undoable: false })
  // Park the playhead on a spoken line so the first thing a visitor sees is a caption,
  // not an empty frame before the first word. Preview applies it once the video loads.
  const show = transcript.words[Math.min(4, transcript.words.length - 1)]
  if (show) {
    const time = show.start + 0.15
    setUi({ time })
    // If the preview's metadata already loaded (fast local blob), its one-shot restore has run
    // with time 0: seek it now, or the sample opens on the empty first frame.
    const v = getVideo()
    if (v && v.readyState >= 1 && v.currentTime === 0) v.currentTime = time
  }
}

/** Recompute automatic cuts (silences + fillers) from the current settings. */
export function applyAutoCut(): void {
  const p = getProject()
  if (!p || !p.media || !p.words.length) return
  const s = p.cutSettings
  const transcript: Transcript = { language: p.language ?? 'en', words: p.words.filter((w) => !w.cut), durationSec: p.media.duration }
  const samples = getMedia()?.samples
  // Gaps between words, plus energy-based silences inside long "words" (Whisper often
  // stretches a word over the pause that follows it).
  const quiet = samples && samples.length ? detectSilences(samples, { minGapSec: s.minGapSec, padSec: s.padSec }) : null
  const transcriptGaps = detectSilences(transcript, { minGapSec: s.minGapSec, padSec: s.padSec })
  // Before the first and after the last word, only cut what is actually quiet (speech Whisper missed stays).
  const gapSilences = quiet ? guardEdgeGaps(transcriptGaps, quiet, transcript.words) : transcriptGaps
  const energySilences = quiet ? quietInsideWords(quiet, transcript) : []
  const kept = buildCutList(transcript, {
    removeSilences: s.silences,
    removeFillers: s.fillers,
    minGapSec: s.minGapSec,
    padSec: s.padSec,
    silences: mergeRanges([...gapSilences, ...energySilences]),
  })
  updateProject((pp) => ({ ...pp, autoCuts: invertRanges(kept, p.media!.duration) }))
}

/**
 * Energy silences are only trusted where they fall in the tail of a word (after its
 * likely spoken part) or between words, never across the start of a word.
 */
function quietInsideWords(silences: TimeRange[], t: Transcript): TimeRange[] {
  return silences.filter((r) => !t.words.some((w) => w.start > r.start + 0.02 && w.start < r.end - 0.02))
}

export function clearCuts(): void {
  updateProject((p) => ({ ...p, autoCuts: [], words: p.words.map((w) => (w.cut ? { ...w, cut: false } : w)) }))
}
