/**
 * Editor glue for AI dubbing: transcript → translation → on-device TTS → stored clips, plus the
 * caption update (translated captions follow the dub). Each change is one undo step.
 */
import { mergeRanges } from '../engine/cutlist'
import type { EngineProgress } from '../engine/types'
import { buildSubCues, retimeTranslation, translationSegments } from '../ai/translate'
import { loadDubAudio, saveDubAudio, type StoredDub } from '../state/persist'
import type { Project } from '../state/project'
import { getProject, updateProject } from '../state/store'
import type { EditorWord } from '../timeline/edit'
import { speakLines } from './client'
import { dubOf, type DubCaptions, type DubEngine, type DubSegment, type DubSettings } from './settings'
import { translateLines } from './translate'
import { setDubStatus } from './status'

export interface DubRequest {
  target: string
  engine: DubEngine
  voice: string
  captions: DubCaptions
}

export type DubProgress = (stage: 'translate' | 'download' | 'speak', p: EngineProgress) => void

const liveWords = (p: Project) => p.words.filter((w) => !w.cut)

/**
 * The lines to dub. Fresh from the transcript, unless an earlier dub already replaced the
 * captions with its translation: then its original lines are the source (never translate a
 * translation).
 */
export function dubSource(p: Project): { lines: Omit<DubSegment, 'id' | 'text'>[]; sourceLang: string; fromDub: boolean; prior: DubSettings | null } {
  const prior = p.dub?.segments.length ? dubOf(p) : null
  if (prior && p.language === prior.target && prior.captions === 'translated') {
    return { lines: prior.segments.map(({ start, end, src }) => ({ start, end, src })), sourceLang: prior.sourceLang, fromDub: true, prior }
  }
  const sourceLang = p.language ?? 'en'
  const words = liveWords(p)
  const segs = translationSegments(words, sourceLang)
  return { lines: segs.map((s) => ({ start: s.start, end: s.end, src: s.text })), sourceLang, fromDub: false, prior }
}

/** Replace the caption words inside [start, end] with `text` spread over that span. */
function retimeSpan(words: EditorWord[], seg: Pick<DubSegment, 'start' | 'end' | 'text' | 'id'>, lang: string): EditorWord[] {
  const eps = 0.02
  const inside = (w: EditorWord) => w.start >= seg.start - eps && w.end <= seg.end + eps
  const before = words.filter((w) => w.end <= seg.start + eps && !inside(w))
  const after = words.filter((w) => w.start >= seg.end - eps && !inside(w))
  const fresh = retimeTranslation([{ text: seg.text, start: seg.start, end: seg.end }], seg.text, { targetLang: lang, idPrefix: `${seg.id}~e${Date.now().toString(36)}` })
  return [...before, ...fresh, ...after]
}

/** Translate, synthesize and store a dub for the open project, then update the captions. */
export async function generateDub(req: DubRequest, onProgress: DubProgress, signal?: AbortSignal): Promise<{ lines: number; via: string }> {
  const p = getProject()
  if (!p || !p.words.length) throw new Error('Generate captions first')
  const { lines, sourceLang, fromDub, prior } = dubSource(p)
  if (!lines.length) throw new Error('Nothing to dub')

  // 1. Translation (reuse the earlier dub's lines when only the voice changes).
  let texts: string[]
  let via = 'none'
  if (fromDub && prior && prior.target === req.target) texts = prior.segments.map((s) => s.text)
  else {
    const r = await translateLines(
      lines.map((l) => l.src),
      sourceLang,
      req.target,
      (x) => onProgress(x.stage === 'download' ? 'download' : 'translate', x),
      signal,
    )
    texts = r.texts
    via = r.via
  }
  const stamp = Date.now().toString(36)
  const segments: DubSegment[] = lines.map((l, i) => ({ ...l, id: `${stamp}.${i}`, text: (texts[i] ?? '').replace(/\s+/g, ' ').trim() }))

  // 2. Voice (system voices speak live in the preview and store nothing).
  let audioKey = ''
  if (req.engine !== 'system') {
    const res = await speakLines(
      req.engine,
      req.target,
      req.voice,
      segments.map((s) => s.text),
      (x) => onProgress(x.stage === 'download' ? 'download' : 'speak', x),
      signal,
    )
    audioKey = `a${stamp}`
    const clips: StoredDub['clips'] = {}
    segments.forEach((s, i) => {
      if (res.clips[i]?.length) clips[s.id] = res.clips[i]
    })
    await saveDubAudio(p.id, { key: audioKey, sampleRate: res.sampleRate, clips })
  }
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')

  // 3. Project: dub settings + captions, one undo step.
  updateProject((pp) => {
    const cur = dubOf(pp)
    const dub: DubSettings = {
      ...cur,
      enabled: true,
      target: req.target,
      sourceLang,
      engine: req.engine,
      voice: req.voice,
      captions: req.captions,
      segments,
      audioKey,
    }
    const next: Project = { ...pp, dub }
    const captionsInTarget = pp.language === req.target
    if (req.captions === 'translated' && !captionsInTarget) {
      const words = liveWords(pp)
      const segs = translationSegments(words, sourceLang)
      // Same segmentation as `dubSource` (same words), so line i maps to segment i.
      const translated: EditorWord[] =
        segs.length === segments.length
          ? segs.flatMap((s, i) => retimeTranslation(words.slice(s.from, s.to), segments[i].text, { targetLang: req.target, idPrefix: `${words[s.from].id}~dub${stamp}` }))
          : segments.flatMap((s) => retimeTranslation([{ text: s.src, start: s.start, end: s.end }], s.text, { targetLang: req.target, idPrefix: `${s.id}~dub` }))
      const handCuts = pp.words.filter((w) => w.cut).map((w) => ({ start: w.start, end: w.end }))
      Object.assign(next, { words: translated, meta: {}, language: req.target, autoCuts: mergeRanges([...pp.autoCuts, ...handCuts]), subtitles: undefined })
    } else if (req.captions === 'bilingual') {
      // Second line in whichever language the main captions are not.
      next.subtitles = buildSubCues(segments, segments.map((s) => (captionsInTarget ? s.src : s.text)))
    }
    return next
  })
  setDubStatus({ clipsKey: audioKey })
  return { lines: segments.length, via }
}

/** Edit one dubbed line's text (and the caption words in its span when captions follow the dub). */
export function setDubLine(id: string, text: string): void {
  updateProject(
    (p) => {
      const d = dubOf(p)
      const seg = d.segments.find((s) => s.id === id)
      if (!seg) return p
      const clean = text.replace(/\s+/g, ' ')
      const segments = d.segments.map((s) => (s.id === id ? { ...s, text: clean } : s))
      const next: Project = { ...p, dub: { ...d, segments } }
      if (d.captions === 'translated' && p.language === d.target) next.words = retimeSpan(p.words, { ...seg, text: clean.trim() }, d.target)
      if (d.captions === 'bilingual' && p.subtitles && p.language !== d.target) next.subtitles = buildSubCues(segments, segments.map((s) => s.text))
      return next
    },
    { key: `dub-line-${id}` },
  )
}

/** Re-synthesize one line after its text changed. */
export async function revoiceLine(id: string, signal?: AbortSignal): Promise<void> {
  const p = getProject()
  if (!p) return
  const d = dubOf(p)
  const seg = d.segments.find((s) => s.id === id)
  if (!seg || d.engine === 'system') return
  const stored = await loadDubAudio(p.id, d.audioKey)
  const res = await speakLines(d.engine, d.target, d.voice, [seg.text], undefined, signal)
  const clips = { ...(stored?.clips ?? {}) }
  if (res.clips[0]?.length) clips[id] = res.clips[0]
  else delete clips[id]
  const audioKey = `a${Date.now().toString(36)}`
  await saveDubAudio(p.id, { key: audioKey, sampleRate: res.sampleRate, clips })
  updateProject((pp) => ({ ...pp, dub: { ...dubOf(pp), audioKey } }))
  setDubStatus({ clipsKey: audioKey })
}

type Patch = Partial<Omit<DubSettings, 'segments' | 'audioKey'>>

/** Change mix settings (slider drags coalesce by `key`). */
export function setDub(patch: Patch, key?: string): void {
  updateProject((p) => ({ ...p, dub: { ...dubOf(p), ...patch } }), key ? { key } : {})
}

/** Remove the dub (captions stay as they are; undo brings everything back). */
export function removeDub(): void {
  updateProject((p) => {
    const next = { ...p }
    delete next.dub
    return next
  })
}
