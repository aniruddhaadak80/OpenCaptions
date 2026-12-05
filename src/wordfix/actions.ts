/**
 * Store-bound word-fix actions: build a fix for the selected words (AI voice or bleep), apply it
 * as one undo step, or fall back to cutting the words.
 */
import type { ProgressCallback } from '../engine/types'
import { decodeAudioFull } from '../export/sources'
import { getMedia } from '../state/media'
import { newId, type Project } from '../state/project'
import { getProject, updateProject } from '../state/store'
import { cutWords } from '../textedit/actions'
import type { EditorWord } from '../timeline/edit'
import { speakFix } from './engine'
import { REF_MAX_SEC, REF_MIN_SEC, voiceLanguageSupported } from './model'
import { beepPatch, buildPatch, estimatePitch, fixSlot, quietSpans, sampleRoomTone, speechRms } from './splice'
import { fixTokens, overlapping, retimeFix } from './timing'
import { encodePcm16, MAX_FIX_CHARS, PATCH_RATE, wordFixesOf, type WordFix, type WordFixKind } from './types'

export interface FixSpan {
  from: number
  to: number
}

/** A generated fix waiting for Apply: the record plus its audio for the preview player. */
export interface FixDraft {
  fix: WordFix
  span: FixSpan
  /** The words the fix was built for (a stale draft is refused). */
  ids: string[]
  audio: Float32Array
  sampleRate: number
}

export class WordFixError extends Error {
  constructor(
    message: string,
    readonly code: 'no-media' | 'no-audio' | 'no-reference' | 'language' | 'stale' | 'empty',
  ) {
    super(message)
    this.name = 'WordFixError'
  }
}

// ── source audio (decoded once per media blob, model rate, mono) ───────

let decoded: { blob: Blob; pcm: Float32Array } | null = null

export async function sourcePcm(): Promise<Float32Array> {
  const media = getMedia()
  if (!media) throw new WordFixError('No video is open', 'no-media')
  if (decoded?.blob === media.blob) return decoded.pcm
  const full = await decodeAudioFull(media.blob, PATCH_RATE)
  if (!full || !full.channels.length) throw new WordFixError('This video has no audio', 'no-audio')
  let pcm = full.channels[0]
  if (full.channels.length > 1) {
    pcm = new Float32Array(full.channels[0].length)
    for (const c of full.channels) for (let i = 0; i < pcm.length; i++) pcm[i] += c[i] / full.channels.length
  }
  if (full.sampleRate !== PATCH_RATE) {
    const { resampleLinear } = await import('../dub/stretch')
    pcm = resampleLinear(pcm, full.sampleRate, PATCH_RATE)
  }
  decoded = { blob: media.blob, pcm }
  return pcm
}

/** Test seam: forget the decoded audio. */
export function resetSourcePcm(): void {
  decoded = null
}

const slice = (pcm: Float32Array, a: number, b: number) => pcm.subarray(Math.max(0, Math.round(a * PATCH_RATE)), Math.min(pcm.length, Math.round(b * PATCH_RATE)))

/**
 * Reference audio for cloning: only this video's own speaker. Words of the same speaker around
 * the edit (never the words being replaced, never removed ones), nearest first, up to 12 s.
 */
export function referenceSpans(words: readonly EditorWord[], span: FixSpan, maxSec = REF_MAX_SEC): { start: number; end: number }[] {
  const speaker = words[span.from]?.speaker
  const anchor = words[span.from]?.start ?? 0
  const candidates = words
    .map((w, i) => ({ w, i }))
    .filter(({ w, i }) => (i < span.from || i > span.to) && !w.cut && w.end > w.start && (speaker === undefined || w.speaker === speaker))
    .sort((a, b) => Math.abs(a.w.start - anchor) - Math.abs(b.w.start - anchor))
  const picked: { start: number; end: number }[] = []
  let total = 0
  for (const { w } of candidates) {
    if (total >= maxSec) break
    const d = Math.min(w.end - w.start, maxSec - total)
    picked.push({ start: w.start, end: w.start + d })
    total += d
  }
  return picked.sort((a, b) => a.start - b.start)
}

function referenceAudio(pcm: Float32Array, spans: readonly { start: number; end: number }[]): Float32Array {
  const parts = spans.map((s) => slice(pcm, s.start, s.end))
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

function checkSpan(p: Project, span: FixSpan, text: string): { words: EditorWord[]; ids: string[] } {
  const words = p.words
  if (!words[span.from] || !words[span.to] || span.to < span.from) throw new WordFixError('Select the words to fix', 'stale')
  if (!fixTokens(text).length) throw new WordFixError('Type the corrected words', 'empty')
  return { words, ids: words.slice(span.from, span.to + 1).map((w) => w.id) }
}

function makeFix(kind: WordFixKind, slot: { start: number; end: number }, voice: { start: number; end: number }, text: string, original: string, audio: Float32Array): WordFix {
  return {
    id: newId().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) || `f${Date.now().toString(36)}`,
    start: slot.start,
    end: slot.end,
    voiceStart: voice.start,
    voiceEnd: voice.end,
    text: text.trim().slice(0, MAX_FIX_CHARS),
    original: original.slice(0, 500),
    kind,
    pcm: encodePcm16(audio),
    sampleRate: PATCH_RATE,
    createdAt: Date.now(),
  }
}

const originalText = (words: readonly EditorWord[], span: FixSpan) =>
  words
    .slice(span.from, span.to + 1)
    .map((w) => w.text)
    .join(' ')

/** Regenerate the selected words as `text` in the speaker's own voice (model must be downloaded). */
export async function generateVoiceFix(span: FixSpan, text: string, onProgress?: ProgressCallback, signal?: AbortSignal): Promise<FixDraft> {
  const p = getProject()
  if (!p) throw new WordFixError('No project', 'no-media')
  if (!voiceLanguageSupported(p.language)) throw new WordFixError('The voice model speaks English only', 'language')
  const { words, ids } = checkSpan(p, span, text)
  const pcm = await sourcePcm()
  const refSpans = referenceSpans(words, span)
  const reference = referenceAudio(pcm, refSpans)
  if (reference.length < REF_MIN_SEC * PATCH_RATE) throw new WordFixError('Not enough of this speaker’s voice to copy', 'no-reference')

  const speech = await speakFix(text.trim(), reference, onProgress, signal)
  const a = words[span.from]
  const b = words[span.to]
  const original = slice(pcm, a.start, b.end)
  const targetRms = speechRms(original, PATCH_RATE) || speechRms(reference, PATCH_RATE)
  const targetPitch = estimatePitch(original, PATCH_RATE) ?? estimatePitch(reference, PATCH_RATE)
  const duration = p.media?.duration ?? pcm.length / PATCH_RATE
  const tone = sampleRoomTone(pcm, PATCH_RATE, quietSpans(words, a.start, { duration }))
  const slot = fixSlot(words, span.from, span.to, speech.audio.length / speech.sampleRate, duration)
  const patch = buildPatch({
    voice: speech.audio,
    voiceRate: speech.sampleRate,
    sampleRate: PATCH_RATE,
    length: Math.round((slot.end - slot.start) * PATCH_RATE),
    tone,
    targetRms,
    targetPitch,
  })
  const fix = makeFix('voice', slot, { start: slot.start + patch.voiceStart, end: slot.start + patch.voiceEnd }, text, originalText(words, span), patch.data)
  fix.engine = (globalThis as { __OC_FAKE_TTS__?: unknown }).__OC_FAKE_TTS__ === true ? 'test' : 'chatterbox'
  return { fix, span, ids, audio: patch.data, sampleRate: PATCH_RATE }
}

/** Fallback: bleep the selected words and show the retyped text in the captions. */
export function beepFix(span: FixSpan, text: string): FixDraft {
  const p = getProject()
  if (!p) throw new WordFixError('No project', 'no-media')
  const { words, ids } = checkSpan(p, span, text)
  const slot = { start: words[span.from].start, end: Math.max(words[span.to].end, words[span.from].start + 0.05) }
  const audio = beepPatch(Math.round((slot.end - slot.start) * PATCH_RATE), PATCH_RATE)
  return { fix: makeFix('beep', slot, slot, text, originalText(words, span), audio), span, ids, audio, sampleRate: PATCH_RATE }
}

/** Put a draft into the project (one undo step). Returns false when the words changed meanwhile. */
export function applyFix(draft: FixDraft): boolean {
  const p = getProject()
  if (!p) return false
  const now = p.words.slice(draft.span.from, draft.span.to + 1).map((w) => w.id)
  if (now.length !== draft.ids.length || now.some((id, i) => id !== draft.ids[i])) return false
  const { fix, span } = draft
  updateProject((q) => {
    const replaced = new Set(overlapping(wordFixesOf(q), fix.start, fix.end).map((f) => f.id))
    const wordFixes = [...wordFixesOf(q).filter((f) => !replaced.has(f.id)), fix].sort((x, y) => x.start - y.start)
    const next: Project = { ...q, words: retimeFix(q.words, span.from, span.to, fix.text, fix.voiceStart, fix.voiceEnd), wordFixes }
    if (fix.kind === 'voice') next.provenance = { ...q.provenance, aiVoice: true }
    return next
  })
  return true
}

/** Fallback: cut the selected words instead. */
export function cutInstead(span: FixSpan): void {
  cutWords(span)
}

/** Remove one fix's audio (the retyped text stays; Ctrl+Z restores the original words). */
export function removeFix(id: string): void {
  updateProject((q) => ({ ...q, wordFixes: wordFixesOf(q).filter((f) => f.id !== id) }))
}
