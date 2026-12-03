/**
 * AI Clips: find the most shareable 15–60 s moments in a long transcript, fully on-device.
 * Pure heuristics (no model needed); an optional local LLM can re-rank the result via
 * `blendLlmScores`.
 */
import { emojiFor, normalizeWord } from '../captions/emoji'
import { isKeyword } from '../captions/keywords'
import type { Word } from '../engine/types'
import { energyScore, type EnergyTrack } from './energy'
import { HOOK_PHRASES, HOOK_WORDS, POWER_WORDS, STOPWORDS, WEAK_OPENERS } from './lexicon'
import { joinText, splitSegments, type Segment } from './segments'

export interface ClipBreakdown {
  /** How strongly the opening line grabs attention. */
  hook: number
  /** Starts at the beginning of a thought and ends on a finished one. */
  completeness: number
  /** Share of meaty words (numbers, power words, long content words). */
  keywords: number
  /** Delivery loudness vs. the speaker's average (null without audio). */
  energy: number | null
  /** Speaking pace and absence of dead air. */
  pace: number
  /** Fit to the 20–45 s sweet spot. */
  duration: number
}

export interface Clip {
  id: string
  /** Source seconds (already padded slightly for breathing room). */
  start: number
  end: number
  /** 0–100. */
  score: number
  breakdown: ClipBreakdown
  /** One-line human explanation of the score. */
  reason: string
  /** Opening sentence: the hook as spoken. */
  hookText: string
  text: string
  keywords: string[]
}

export interface FindClipsOptions {
  minSec?: number
  maxSec?: number
  maxClips?: number
  /** Whole media duration, for clamping padding. */
  duration?: number
  energy?: EnergyTrack | null
  /** Join words with spaces (false for zh/ja/th). */
  spaced?: boolean
}

export const CLIP_WEIGHTS = { hook: 0.3, completeness: 0.2, keywords: 0.15, energy: 0.2, pace: 0.1, duration: 0.05 } as const

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x)

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.replace(/^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu, ''))
    .filter(Boolean)
}

/** 0..1 hook strength of an opening line, with the reasons that fired. */
export function hookScore(opening: string): { score: number; reasons: string[] } {
  const text = opening.trim()
  const lower = text.toLowerCase()
  const toks = tokens(text)
  const reasons: string[] = []
  let s = 0.3
  if (!toks.length) return { score: 0, reasons }
  if (text.includes('?')) {
    s += 0.25
    reasons.push('opens with a question')
  }
  const first6 = toks.slice(0, 6).join(' ')
  const phrase = HOOK_PHRASES.find((p) => first6.startsWith(p) || first6.includes(` ${p}`) || first6 === p)
  if (phrase) {
    s += 0.3
    reasons.push(`hook phrase “${phrase}”`)
  } else if (HOOK_PHRASES.some((p) => lower.includes(p))) {
    s += 0.15
    reasons.push('hook phrase')
  }
  const hookHits = toks.filter((t) => HOOK_WORDS.has(t)).length
  if (hookHits) {
    s += Math.min(0.2, hookHits * 0.1)
    if (!phrase) reasons.push('curiosity words')
  }
  if (/\d/.test(text)) {
    s += 0.1
    reasons.push('concrete number')
  }
  if (toks.includes('you') || toks.includes('your')) s += 0.1
  if (toks.length >= 3 && toks.length <= 14) s += 0.1
  else if (toks.length > 25) s -= 0.1
  if (WEAK_OPENERS.has(toks[0])) {
    s -= 0.3
    reasons.push(`starts mid-thought (“${toks[0]}”)`)
  }
  return { score: clamp01(s), reasons }
}

/** Meaty-word density 0..1 and the top keywords (most frequent first). */
export function keywordDensity(words: readonly Pick<Word, 'text'>[]): { score: number; keywords: string[] } {
  if (!words.length) return { score: 0, keywords: [] }
  const counts = new Map<string, number>()
  let hits = 0
  for (const w of words) {
    const n = normalizeWord(w.text)
    if (!n) continue
    const strong = isKeyword(w.text) || POWER_WORDS.has(n) || /\d/.test(w.text)
    if (strong) hits++
    if ((strong || emojiFor(w.text)) && !STOPWORDS.has(n) && n.length > 2) counts.set(n, (counts.get(n) ?? 0) + 1)
  }
  const keywords = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .map(([k]) => k)
    .slice(0, 5)
  return { score: clamp01(hits / words.length / 0.22), keywords }
}

/** Speaking pace 0..1: ~2.2–3.6 words/s is ideal; long dead air is penalised. */
export function paceScore(words: readonly Word[], start: number, end: number): number {
  const dur = Math.max(0.1, end - start)
  const wps = words.length / dur
  let s = wps < 1.2 ? 0 : wps < 2.2 ? (wps - 1.2) / 1.0 : wps <= 3.6 ? 1 : Math.max(0.5, 1 - (wps - 3.6) / 2)
  let dead = 0
  for (let i = 1; i < words.length; i++) dead += Math.max(0, words[i].start - words[i - 1].end - 0.7)
  s -= Math.min(0.6, (dead / dur) * 2)
  return clamp01(s)
}

export function durationScore(sec: number, minSec = 15, maxSec = 60): number {
  if (sec < minSec || sec > maxSec) return 0
  if (sec >= 20 && sec <= 45) return 1
  return 0.75
}

export function completenessScore(segs: readonly Segment[], i: number, j: number, words: readonly Word[]): number {
  const prev = segs[i - 1]
  let s = !prev || prev.terminal ? 0.5 : 0.25
  const last = segs[j]
  const after = words[last.to]
  if (last.terminal) s += 0.5
  else if (!after || after.start - last.end >= 0.6) s += 0.3
  else s += 0.1
  return clamp01(s)
}

/** Combine component scores into 0..100 (energy's weight is redistributed when absent). */
export function combineScore(b: ClipBreakdown): number {
  let total = 0
  let weight = 0
  for (const k of Object.keys(CLIP_WEIGHTS) as (keyof ClipBreakdown)[]) {
    const v = b[k]
    if (v == null) continue
    total += v * CLIP_WEIGHTS[k]
    weight += CLIP_WEIGHTS[k]
  }
  return weight ? Math.round((total / weight) * 100) : 0
}

const LABELS: Record<keyof ClipBreakdown, [string, string]> = {
  hook: ['strong hook', 'weak hook'],
  completeness: ['complete thought', 'cuts mid-sentence'],
  keywords: ['keyword-dense', 'few keywords'],
  energy: ['high-energy delivery', 'low energy'],
  pace: ['tight pacing', 'slow pacing'],
  duration: ['ideal length', 'awkward length'],
}

/** One-line reason: the two strongest components, the weakest, and what fired in the hook. */
export function explain(b: ClipBreakdown, hookReasons: string[], keywords: string[]): string {
  const entries = (Object.keys(LABELS) as (keyof ClipBreakdown)[])
    .filter((k) => k !== 'duration' && b[k] != null)
    .map((k) => [k, b[k] as number] as const)
    .sort((x, y) => y[1] - x[1])
  const good = entries.filter(([, v]) => v >= 0.6).slice(0, 2)
  const parts: string[] = good.map(([k]) => {
    if (k === 'hook' && hookReasons.length) return `${LABELS.hook[0]} (${hookReasons[0]})`
    if (k === 'keywords' && keywords.length) return `${LABELS.keywords[0]}: ${keywords.slice(0, 3).join(', ')}`
    return LABELS[k][0]
  })
  const worst = entries[entries.length - 1]
  if (worst && worst[1] < 0.4) parts.push(LABELS[worst[0]][1])
  if (!parts.length) parts.push('balanced moment')
  const s = parts.join(' · ')
  return s[0].toUpperCase() + s.slice(1)
}

function overlap(a: { start: number; end: number }, b: { start: number; end: number }): number {
  return Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start))
}

/** Score every sentence-aligned window of 15–60 s and return the best non-overlapping ones. */
export function findClips(words: readonly Word[], opts: FindClipsOptions = {}): Clip[] {
  const minSec = opts.minSec ?? 15
  const maxSec = opts.maxSec ?? 60
  const maxClips = opts.maxClips ?? 5
  const spaced = opts.spaced ?? true
  const duration = opts.duration ?? (words.length ? words[words.length - 1].end : 0)
  if (!words.length) return []
  const segs = splitSegments(words, { spaced })
  const candidates: Clip[] = []
  for (let i = 0; i < segs.length; i++) {
    const hook = hookScore(segs[i].text)
    for (let j = i; j < segs.length; j++) {
      const start = segs[i].start
      const end = segs[j].end
      const len = end - start
      if (len > maxSec) break
      if (len < minSec) continue
      const clipWords = words.slice(segs[i].from, segs[j].to)
      const kw = keywordDensity(clipWords)
      const breakdown: ClipBreakdown = {
        hook: hook.score,
        completeness: completenessScore(segs, i, j, words),
        keywords: kw.score,
        energy: opts.energy ? energyScore(opts.energy, start, end) : null,
        pace: paceScore(clipWords, start, end),
        duration: durationScore(len, minSec, maxSec),
      }
      candidates.push({
        id: '',
        start: Math.max(0, start - 0.15),
        end: Math.min(duration || end + 0.3, end + 0.3),
        score: combineScore(breakdown),
        breakdown,
        reason: explain(breakdown, hook.reasons, kw.keywords),
        hookText: segs[i].text,
        text: joinText(clipWords, spaced),
        keywords: kw.keywords,
      })
    }
  }
  candidates.sort((a, b) => b.score - a.score || b.breakdown.hook - a.breakdown.hook || a.start - b.start)
  const picked: Clip[] = []
  for (const c of candidates) {
    if (picked.length >= maxClips) break
    const clash = picked.some((p) => overlap(p, c) > 0.25 * Math.min(p.end - p.start, c.end - c.start))
    if (!clash) picked.push(c)
  }
  return picked.map((c, k) => ({ ...c, id: `clip-${k + 1}` }))
}

/**
 * Read a 0–10 rating from small-LLM output. Only a number at the very start counts (small
 * models often ramble; anything else is treated as "no opinion" and ignored).
 */
export function parseRating(text: string): number | null {
  const m = text.trim().match(/^(?:rating\s*[:=]?\s*)?(\d{1,2}(?:\.\d+)?)(?:\s*\/\s*10)?(?![\d])/i)
  if (!m) return null
  const v = Number(m[1])
  return v >= 0 && v <= 10 ? v : null
}

/** Blend 0–10 LLM ratings into heuristic scores (default 20 % LLM) and re-sort. */
export function blendLlmScores(clips: readonly Clip[], ratings: readonly (number | null)[], weight = 0.2): Clip[] {
  return clips
    .map((c, i) => {
      const r = ratings[i]
      if (r == null) return c
      const score = Math.round((1 - weight) * c.score + weight * r * 10)
      return { ...c, score, reason: `${c.reason} · AI rated ${r}/10` }
    })
    .sort((a, b) => b.score - a.score)
}

/** Prompt asking a small instruct model to rate one clip with a single number. */
export function clipRatingPrompt(clip: Pick<Clip, 'text'>): { role: 'system' | 'user'; content: string }[] {
  return [
    {
      role: 'system',
      content:
        'You judge short-form video clips (TikTok, Reels, Shorts). Rate how likely the clip is to go viral: strong hook, one self-contained idea, emotional or useful payoff. Answer with a single integer from 0 to 10 and nothing else.',
    },
    { role: 'user', content: `Clip transcript: "${clip.text.slice(0, 600)}"\nRating (0-10):` },
  ]
}
