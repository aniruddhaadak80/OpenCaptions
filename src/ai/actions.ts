/**
 * Glue between the pure AI scorers / on-device models and the editor state. Every project
 * change goes through `updateProject`, so each AI action is a single undo step.
 */
import { seek } from '../app/player'
import { mergeRanges } from '../engine/cutlist'
import type { Device, EngineProgress, TimeRange } from '../engine/types'
import { getMedia, setMedia } from '../state/media'
import { saveMedia, saveProject } from '../state/persist'
import { newId, type Project } from '../state/project'
import { getProject, loadProject, setUi, updateProject } from '../state/store'
import type { EditorWord } from '../timeline/edit'
import { blendLlmScores, clipRatingPrompt, findClips, parseRating, type Clip } from './clips'
import { generateText, translateTexts } from './client'
import { applyEmojiMeta, applyEmphasisMeta, pickEmoji, pickEmphasis } from './emphasis'
import { energyTrack, type EnergyTrack } from './energy'
import { suggestMetadata, titlePrompt, withLlmTitle, type ClipMetadata } from './metadata'
import {
  buildSubCues,
  isSpaced,
  pickTranslationModel,
  retimeTranslation,
  translationSegments,
} from './translate'

let energyCache: { samples: Float32Array; track: EnergyTrack } | null = null

/** Loudness envelope of the open media (cached), or null while audio is still decoding. */
export function currentEnergy(): EnergyTrack | null {
  const samples = getMedia()?.samples
  if (!samples || !samples.length) return null
  if (energyCache?.samples !== samples) energyCache = { samples, track: energyTrack(samples) }
  return energyCache.track
}

function liveWords(p: Project): EditorWord[] {
  return p.words.filter((w) => !w.cut)
}

export interface LlmOptions {
  enabled: boolean
  device: Device
  onProgress?: (p: EngineProgress) => void
  signal?: AbortSignal
}

/** Find the best clips. With `llm.enabled`, a local LLM re-ranks the top candidates. */
export async function detectClips(opts: { maxClips?: number; llm?: LlmOptions } = {}): Promise<Clip[]> {
  const p = getProject()
  if (!p || !p.words.length) return []
  const clips = findClips(liveWords(p), {
    duration: p.media?.duration,
    energy: currentEnergy(),
    maxClips: opts.maxClips ?? 5,
    spaced: isSpaced(p.language),
  })
  if (!opts.llm?.enabled || clips.length < 2) return clips
  const ratings: (number | null)[] = []
  for (const c of clips) {
    const out = await generateText(clipRatingPrompt(c), {
      device: opts.llm.device,
      maxNewTokens: 4,
      onProgress: opts.llm.onProgress,
      signal: opts.llm.signal,
    })
    ratings.push(parseRating(out))
  }
  return blendLlmScores(clips, ratings)
}

/** Ranges that remove everything outside [start, end). */
function outside(range: TimeRange, duration: number): TimeRange[] {
  const r: TimeRange[] = []
  if (range.start > 0.01) r.push({ start: 0, end: range.start })
  if (range.end < duration - 0.01) r.push({ start: range.end, end: duration })
  return r
}

/** Trim the current project to the clip (undoable: it only adds cuts). */
export function trimToClip(clip: Pick<Clip, 'start' | 'end'>): void {
  updateProject((p) => {
    const d = p.media?.duration ?? clip.end
    return { ...p, autoCuts: mergeRanges([...p.autoCuts, ...outside(clip, d)]) }
  })
  seek(clip.start)
}

/** Open the clip as a separate project sharing the same video (the original is untouched). */
export async function openClipAsProject(clip: Pick<Clip, 'start' | 'end'>, name: string): Promise<Project | null> {
  const p = getProject()
  const media = getMedia()
  if (!p || !media) return null
  const d = p.media?.duration ?? clip.end
  const inRange = (w: EditorWord) => w.end > clip.start && w.start < clip.end
  const words = p.words.filter(inRange)
  const ids = new Set(words.map((w) => w.id))
  const meta = Object.fromEntries(Object.entries(p.meta).filter(([id]) => ids.has(id)))
  const now = Date.now()
  const next: Project = {
    ...structuredClone(p),
    id: newId(),
    name,
    createdAt: now,
    updatedAt: now,
    words: structuredClone(words),
    meta,
    autoCuts: mergeRanges([...p.autoCuts.filter((r) => r.end > clip.start && r.start < clip.end), ...outside(clip, d)]),
    subtitles: p.subtitles?.filter((c) => c.end > clip.start && c.start < clip.end),
  }
  setMedia({ ...media, url: URL.createObjectURL(media.blob) })
  loadProject(next)
  setUi({ time: clip.start, playing: false, selectedWordId: null, editingWordId: null, dialog: null })
  await saveProject(next)
  await saveMedia(next.id, media.blob)
  return next
}

/** Title / hashtag / description ideas for a clip (heuristic, optionally LLM-written). */
export async function clipMetadata(clip: Pick<Clip, 'start' | 'end' | 'text'>, llm?: LlmOptions): Promise<ClipMetadata> {
  const p = getProject()
  if (!p) return { titles: [], hashtags: [], description: '' }
  const words = liveWords(p).filter((w) => w.end > clip.start && w.start < clip.end)
  const base = suggestMetadata(words, { spaced: isSpaced(p.language) })
  if (!llm?.enabled) return base
  const out = await generateText(titlePrompt(clip.text), {
    device: llm.device,
    maxNewTokens: 24,
    onProgress: llm.onProgress,
    signal: llm.signal,
  })
  return withLlmTitle(base, out)
}

export type TranslateMode = 'replace' | 'bilingual'

/** Translate captions on-device. `replace` swaps the words; `bilingual` adds a second line. */
export async function translateCaptions(
  target: string,
  mode: TranslateMode,
  onProgress: (p: EngineProgress) => void,
  signal?: AbortSignal,
): Promise<void> {
  const p = getProject()
  if (!p || !p.words.length) throw new Error('Generate captions first')
  const source = p.language ?? 'en'
  const model = pickTranslationModel(source, target)
  if (!model) throw new Error(source === target ? 'Captions are already in that language' : `No on-device model for ${source} → ${target}`)
  const words = liveWords(p)
  const segs = translationSegments(words, source)
  const out = await translateTexts(
    model,
    segs.map((s) => s.text),
    onProgress,
    signal,
  )
  const stamp = Date.now().toString(36)
  if (mode === 'bilingual') {
    updateProject((pp) => ({ ...pp, subtitles: buildSubCues(segs, out) }))
    return
  }
  const translated: EditorWord[] = segs.flatMap((s, i) =>
    retimeTranslation(words.slice(s.from, s.to), out[i] ?? '', { targetLang: target, idPrefix: `${words[s.from].id}~${target}${stamp}` }),
  )
  // Words cut by hand become plain cuts so the edit stays the same after their ids change.
  const handCuts = p.words.filter((w) => w.cut).map((w) => ({ start: w.start, end: w.end }))
  updateProject((pp) => ({
    ...pp,
    words: translated,
    meta: {},
    language: target,
    autoCuts: mergeRanges([...pp.autoCuts, ...handCuts]),
    subtitles: undefined,
  }))
}

export function clearBilingual(): void {
  updateProject((p) => ({ ...p, subtitles: undefined }))
}

/** Smarter keyword emphasis (meaning + position + vocal stress). */
export function applySmartEmphasis(density: number): number {
  const p = getProject()
  if (!p) return 0
  const words = liveWords(p)
  const picked = pickEmphasis(words, { density, energy: currentEnergy() })
  updateProject((pp) => ({ ...pp, meta: applyEmphasisMeta(pp.meta, words, picked) }))
  return picked.size
}

/** At most one well-chosen emoji per sentence; other automatic emoji are suppressed. */
export function applySmartEmoji(): number {
  const p = getProject()
  if (!p) return 0
  const words = liveWords(p)
  const picked = pickEmoji(words, { energy: currentEnergy() })
  updateProject((pp) => ({ ...pp, meta: applyEmojiMeta(pp.meta, words, picked) }))
  return picked.size
}
