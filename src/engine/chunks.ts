/**
 * Long-media transcription helpers: plan overlapping Whisper chunks and stitch their words back
 * together without duplicates. Pure functions (no DOM, no model), shared by the browser worker
 * pipeline, the demo engine and the Node CLI.
 */
import { frameRms, SAMPLE_RATE } from './silence'
import type { Word } from './types'

/** One Whisper window. Consecutive chunks overlap by `overlapSec` so no word is cut in half. */
export interface Chunk {
  index: number
  /** Seconds from the start of the media. */
  start: number
  end: number
}

export interface ChunkPlanOptions {
  /** Longest window (Whisper sees 30 s at a time). Default 28. */
  chunkSec?: number
  /** Audio shared by neighbouring windows. Default 2. */
  overlapSec?: number
  /** How far back from the nominal end to look for a quiet cut point. Default 4. */
  searchSec?: number
  sampleRate?: number
}

const FRAME_SEC = 0.05

/**
 * Split audio into overlapping windows. Each window ends at the quietest 50 ms frame in its last
 * `searchSec`, and the next one starts `overlapSec` before that cut. Media no longer than one
 * window is a single chunk.
 */
export function planChunks(audio: Float32Array, opts: ChunkPlanOptions = {}): Chunk[] {
  const sr = opts.sampleRate ?? SAMPLE_RATE
  const chunkSec = opts.chunkSec ?? 28
  const overlapSec = Math.min(opts.overlapSec ?? 2, chunkSec / 4)
  const searchSec = Math.min(opts.searchSec ?? 4, chunkSec / 2)
  const duration = audio.length / sr
  const rms = frameRms(audio, sr, FRAME_SEC)
  return planFromEnergy(duration, (t0, t1) => quietest(rms, t0, t1), { chunkSec, overlapSec, searchSec })
}

/** Same plan from a duration alone (cuts at the nominal end). Used when the audio is not in memory. */
export function planChunksByDuration(durationSec: number, opts: ChunkPlanOptions = {}): Chunk[] {
  const chunkSec = opts.chunkSec ?? 28
  const overlapSec = Math.min(opts.overlapSec ?? 2, chunkSec / 4)
  const searchSec = Math.min(opts.searchSec ?? 4, chunkSec / 2)
  return planFromEnergy(Math.max(0, durationSec), (_t0, t1) => t1, { chunkSec, overlapSec, searchSec })
}

function planFromEnergy(
  duration: number,
  pickCut: (from: number, to: number) => number,
  o: { chunkSec: number; overlapSec: number; searchSec: number },
): Chunk[] {
  const chunks: Chunk[] = []
  let start = 0
  while (duration - start > o.chunkSec) {
    const nominal = start + o.chunkSec
    // Never cut so early that the next window would not move forward by at least half a window.
    const lo = Math.max(nominal - o.searchSec, start + o.overlapSec + o.chunkSec / 2)
    const cut = round3(Math.min(nominal, Math.max(lo, pickCut(lo, nominal))))
    chunks.push({ index: chunks.length, start: round3(start), end: cut })
    start = cut - o.overlapSec
  }
  if (duration - start > 0.05 || chunks.length === 0) chunks.push({ index: chunks.length, start: round3(start), end: round3(duration) })
  return chunks
}

function quietest(rms: Float32Array, from: number, to: number): number {
  const lo = Math.max(0, Math.floor(from / FRAME_SEC))
  const hi = Math.min(rms.length - 1, Math.floor(to / FRAME_SEC))
  if (hi < lo) return to
  let best = hi
  for (let f = hi; f >= lo; f--) if (rms[f] < rms[best]) best = f
  return (best + 0.5) * FRAME_SEC
}

/** Lower-case letters (with their combining vowel signs) and digits only, so "Hello," and "hello" match. */
export function normWord(text: string): string {
  return text.toLocaleLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '')
}

/**
 * Two copies of one spoken word: same text and starts within this many seconds. Whisper's word
 * times move by well under this between windows, while a word said twice in a row ("no, no")
 * is further apart.
 */
const SAME_WORD_SEC = 0.35

function sameWord(a: Word, b: Word): boolean {
  const na = normWord(a.text)
  return na !== '' && na === normWord(b.text) && Math.abs(a.start - b.start) <= SAME_WORD_SEC
}

/**
 * Append the words of the next chunk to the words gathered so far. Words in the overlap
 * `[overlapStart, overlapEnd]` were heard twice: when both chunks agree on a run of words the
 * seam goes in the middle of that run, otherwise at the middle of the overlap. Any copy left
 * straddling the seam is dropped, and times never go backwards.
 */
export function mergeChunkWords(acc: readonly Word[], next: readonly Word[], overlapStart: number, overlapEnd: number): Word[] {
  if (!acc.length) return next.slice()
  if (!next.length) return acc.slice()
  if (overlapEnd <= overlapStart) return dedupeSeam(acc.slice(), next.slice())

  // Indices of the words that touch the overlap on each side.
  let a0 = acc.length
  while (a0 > 0 && acc[a0 - 1].end > overlapStart) a0--
  let b1 = 0
  while (b1 < next.length && next[b1].start < overlapEnd) b1++
  // Only one side heard anything in the overlap: nothing to reconcile.
  if (a0 === acc.length) return dedupeSeam(acc.slice(), next.filter((w) => w.end > acc[acc.length - 1].end))
  if (b1 === 0) return dedupeSeam(acc.slice(), next.slice())

  // Longest run of matching words (same text, close in time) between the two tails.
  let best = { i: -1, j: -1, len: 0 }
  for (let i = a0; i < acc.length; i++) {
    for (let j = 0; j < b1; j++) {
      let len = 0
      while (i + len < acc.length && j + len < b1 && sameWord(acc[i + len], next[j + len])) len++
      if (len > best.len) best = { i, j, len }
    }
  }

  let keepA: Word[]
  let keepB: Word[]
  if (best.len > 0) {
    // Seam in the middle of the agreed run: the left half from the earlier chunk (it heard those
    // words with more context before them), the right half from the later one.
    const m = Math.ceil(best.len / 2)
    keepA = acc.slice(0, best.i + m)
    keepB = next.slice(best.j + m)
  } else {
    const mid = (overlapStart + overlapEnd) / 2
    keepA = acc.filter((w) => (w.start + w.end) / 2 < mid)
    keepB = next.filter((w) => (w.start + w.end) / 2 >= mid)
  }
  return dedupeSeam(keepA, keepB)
}

function dedupeSeam(a: Word[], b: Word[]): Word[] {
  // A word both chunks transcribed but placed on different sides of the seam.
  while (a.length && b.length && sameWord(a[a.length - 1], b[0])) b.shift()
  const last = a[a.length - 1]
  if (last && b.length) {
    const floor = last.start
    b = b.map((w) => (w.start < floor ? { ...w, start: floor, end: Math.max(floor, w.end) } : w))
  }
  return a.concat(b)
}

/** Merge every chunk's words in order. `results[i]` belongs to `chunks[i]`. */
export function mergeAllChunks(chunks: readonly Chunk[], results: readonly (readonly Word[])[]): Word[] {
  let out: Word[] = []
  for (let i = 0; i < chunks.length; i++) {
    const prev = chunks[i - 1]
    out = i === 0 ? results[0].slice() : mergeChunkWords(out, results[i], chunks[i].start, prev ? prev.end : chunks[i].start)
  }
  return out
}

/** Running estimate of time left, from the media seconds processed so far. */
export function estimateEtaSec(processedMediaSec: number, elapsedSec: number, remainingMediaSec: number): number | undefined {
  if (processedMediaSec <= 0 || elapsedSec <= 0) return undefined
  return Math.max(0, Math.round((remainingMediaSec * elapsedSec) / processedMediaSec))
}

function round3(x: number): number {
  return Math.round(x * 1000) / 1000
}

export { SAMPLE_RATE }
