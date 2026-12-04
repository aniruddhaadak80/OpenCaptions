/**
 * Script-guided captions: align the words of a known script to Whisper's word timestamps.
 *
 * A global Needleman–Wunsch alignment (banded for long videos) pairs script tokens with ASR words
 * using spelling + phonetic similarity (see ./phonetic). Every caption word then takes the script's
 * spelling and the ASR timing:
 * - strong match      → script text, ASR timing and id (so per-word styling survives)
 * - weak substitution → script text, ASR timing, marked `low` for review
 * - script-only words → timed into the neighbouring gap (or share a neighbour's span), marked `low`
 * - ASR-only words    → kept as spoken (ad-libs), marked `adlib`
 * Pure and synchronous; used by the editor and the CLI/MCP.
 */
import type { Word } from '../engine/types'
import { tokenKeys, tokenSimilarity, type TokenKeys } from './phonetic'

export type ScriptMark = 'low' | 'adlib'

export interface ScriptToken extends TokenKeys {
  /** Display text, as typed in the script (punctuation kept). */
  text: string
  /** First token of a script line (after the first line). */
  lineStart: boolean
}

export interface AlignOptions {
  /** Transcript language, used to segment scripts in languages written without spaces. */
  language?: string
  /** Start a new caption at each script line (sets `brk: 'split'`). Default false. */
  lineBreaks?: boolean
  /** Similarity at or above which a pair counts as a confident match. Default 0.6. */
  matchThreshold?: number
  /**
   * Leave out runs of this many or more script words that have no audio to sit in (a skipped
   * script line). Shorter runs are words Whisper dropped and are kept. Default 3; 0 keeps all.
   */
  skipRunsOf?: number
}

export interface AlignStats {
  scriptTokens: number
  asrWords: number
  /** Confident matches (spelling or sound). */
  matched: number
  /** Kept ASR timing but the words differ a lot (review). */
  substituted: number
  /** Script words Whisper missed (timing guessed). */
  inserted: number
  /** ASR words not in the script, kept as spoken. */
  adlibs: number
  /** Script words left out because the speaker skipped them (no audio for them). */
  skipped: number
  /** Words marked `low`. */
  low: number
  /** matched / scriptTokens, 0..1. */
  coverage: number
}

export type AlignedWord<W extends Word> = W & { script?: ScriptMark; brk?: 'split' | 'join' }

export interface AlignResult<W extends Word> {
  words: AlignedWord<W>[]
  stats: AlignStats
}

const NO_SPACE = new Set(['zh', 'ja', 'th', 'lo', 'km', 'my', 'bo', 'yue'])
const hasLetters = (s: string) => /[\p{L}\p{N}]/u.test(s)

/** Split a script into tokens. Punctuation-only tokens are glued to their neighbour. */
export function tokenizeScript(script: string, language?: string): ScriptToken[] {
  const lang = (language ?? '').split('-')[0].toLowerCase()
  const lines = script.normalize('NFC').replace(/\r\n?/g, '\n').split('\n')
  const out: ScriptToken[] = []
  let pendingPrefix = ''
  lines.forEach((line, li) => {
    let parts = line.split(/\s+/).filter(Boolean)
    if (NO_SPACE.has(lang) && typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
      const seg = new Intl.Segmenter(lang, { granularity: 'word' })
      parts = parts.flatMap((p) => Array.from(seg.segment(p), (s) => s.segment).filter((s) => s.trim()))
    }
    let first = true
    for (const p of parts) {
      if (!hasLetters(p)) {
        // "—", "...", "।" on their own: attach to the previous token, else to the next one.
        const prev = out[out.length - 1]
        if (prev) prev.text += (NO_SPACE.has(lang) || /^[।॥.,!?;:)\]}"'’”…]+$/u.test(p) ? '' : ' ') + p
        else pendingPrefix += p
        continue
      }
      const text = pendingPrefix ? `${pendingPrefix}${p}` : p
      pendingPrefix = ''
      out.push({ text, lineStart: first && li > 0 && out.length > 0, ...tokenKeys(text) })
      first = false
    }
  })
  return out
}

type Op = { kind: 'M'; i: number; j: number; sim: number } | { kind: 'I'; i: number } | { kind: 'D'; j: number }

const GAP = -0.75
const DIAG = 1
const UP = 2 // script token without ASR word (insertion)
const LEFT = 3 // ASR word without script token (ad-lib)

/** Global alignment of script tokens (rows) to ASR words (columns), banded around the diagonal. */
export function alignTokens(script: readonly TokenKeys[], asr: readonly TokenKeys[], matchThreshold = 0.6): Op[] {
  const n = script.length
  const m = asr.length
  // Band half-width: wide enough for the length difference plus drift, capped at ~30M cells.
  const band = Math.max(1, Math.min(m, Math.max(Math.abs(n - m) + 64, 320, Math.min(1500, Math.ceil(Math.max(n, m) * 0.15))), Math.floor(30e6 / (n + 1) / 2)))
  const width = 2 * band + 1
  const lo = (i: number) => Math.max(0, Math.round((i * m) / Math.max(1, n)) - band)
  const hi = (i: number) => Math.min(m, Math.round((i * m) / Math.max(1, n)) + band)
  const trace = new Uint8Array((n + 1) * width)
  const sims = new Float32Array((n + 1) * width)
  let prev = new Float64Array(m + 1).fill(-Infinity)
  let cur = new Float64Array(m + 1).fill(-Infinity)
  // Row 0: only ad-libs.
  for (let j = lo(0); j <= hi(0); j++) {
    prev[j] = j * GAP
    trace[j - lo(0)] = LEFT
  }
  for (let i = 1; i <= n; i++) {
    cur.fill(-Infinity)
    const a = lo(i)
    const b = hi(i)
    for (let j = a; j <= b; j++) {
      const k = i * width + (j - a)
      let best = prev[j] + GAP
      let dir = UP
      if (j > 0) {
        if (prev[j - 1] > -Infinity) {
          const s = tokenSimilarity(script[i - 1], asr[j - 1])
          sims[k] = s
          const v = prev[j - 1] + (s >= matchThreshold ? 1 + s : s - 1)
          if (v > best) {
            best = v
            dir = DIAG
          }
        }
        const v = cur[j - 1] + GAP
        if (v > best) {
          best = v
          dir = LEFT
        }
      }
      cur[j] = best
      trace[k] = dir
    }
    ;[prev, cur] = [cur, prev]
  }
  // Trace back from (n, m).
  const ops: Op[] = []
  let i = n
  let j = m
  while (i > 0 || j > 0) {
    const k = i * width + (j - lo(i))
    const dir = i === 0 ? LEFT : j === 0 ? UP : trace[k]
    if (dir === DIAG) {
      ops.push({ kind: 'M', i: i - 1, j: j - 1, sim: sims[k] })
      i--
      j--
    } else if (dir === UP) {
      ops.push({ kind: 'I', i: i - 1 })
      i--
    } else {
      ops.push({ kind: 'D', j: j - 1 })
      j--
    }
  }
  return ops.reverse()
}

const MIN_WORD = 0.08

/** Spread `texts` across [start, end] in proportion to their length. */
function spread(texts: readonly string[], start: number, end: number): { start: number; end: number }[] {
  const weights = texts.map((t) => Math.max(1, Array.from(t).length) + 1)
  const total = weights.reduce((s, w) => s + w, 0)
  let t = start
  return weights.map((w) => {
    const d = ((end - start) * w) / total
    const r = { start: round(t), end: round(t + d) }
    t += d
    return r
  })
}

const round = (v: number) => Math.round(v * 1000) / 1000

/**
 * Align `script` to the timed `words`. Returns new words (the input is not modified): script
 * spelling with ASR timing, ad-libs kept, uncertain words marked.
 */
export function alignScript<W extends Word>(words: readonly W[], script: string, opts: AlignOptions = {}): AlignResult<W> {
  const tokens = tokenizeScript(script, opts.language)
  const asr = words.map((w) => tokenKeys(w.text))
  const empty: AlignStats = { scriptTokens: tokens.length, asrWords: words.length, matched: 0, substituted: 0, inserted: 0, adlibs: 0, skipped: 0, low: 0, coverage: 0 }
  if (!tokens.length || !words.length) return { words: words.map((w) => ({ ...w })), stats: empty }
  const threshold = opts.matchThreshold ?? 0.6
  const ops = alignTokens(tokens, asr, threshold)
  const stats = { ...empty }

  // Output slots: timed words, or runs of script tokens that still need timing.
  type Slot = { word: AlignedWord<W> } | { pending: ScriptToken[] }
  const slots: Slot[] = []
  let seq = 0
  const mark = (w: AlignedWord<W>, tk: ScriptToken | null) => {
    if (tk?.lineStart && opts.lineBreaks) w.brk = 'split'
    return w
  }
  for (const op of ops) {
    if (op.kind === 'M') {
      const src = words[op.j]
      const tk = tokens[op.i]
      const strong = op.sim >= threshold
      const w = { ...src, text: tk.text, isFiller: false } as AlignedWord<W>
      delete w.script
      if (!strong) w.script = 'low'
      if (strong) stats.matched++
      else stats.substituted++
      slots.push({ word: mark(w, tk) })
    } else if (op.kind === 'D') {
      const w = { ...words[op.j], script: 'adlib' } as AlignedWord<W>
      stats.adlibs++
      slots.push({ word: w })
    } else {
      stats.inserted++
      const last = slots[slots.length - 1]
      if (last && 'pending' in last) last.pending.push(tokens[op.i])
      else slots.push({ pending: [tokens[op.i]] })
    }
  }

  // Time each run of script-only tokens between its timed neighbours.
  const out: AlignedWord<W>[] = []
  const template = words[0]
  for (let s = 0; s < slots.length; s++) {
    const slot = slots[s]
    if ('word' in slot) {
      out.push(slot.word)
      continue
    }
    const run = slot.pending
    const prev = out[out.length - 1] as AlignedWord<W> | undefined
    const nextSlot = slots.slice(s + 1).find((x): x is { word: AlignedWord<W> } => 'word' in x)
    const next = nextSlot?.word
    const need = MIN_WORD * run.length
    const gapStart = prev ? prev.end : Math.max(0, (next?.start ?? 0) - 0.4 * run.length)
    const gapEnd = next ? next.start : (prev?.end ?? 0) + 0.4 * run.length
    const base = prev ?? next ?? template
    const make = (tk: ScriptToken, r: { start: number; end: number }) =>
      mark({ ...base, id: `${base.id}~s${++seq}`, text: tk.text, start: r.start, end: r.end, isFiller: false, script: 'low', confidence: undefined, cut: undefined, brk: undefined } as AlignedWord<W>, tk)
    const skipRuns = opts.skipRunsOf ?? 3
    if (gapEnd - gapStart >= need) {
      const end = Math.min(gapEnd, gapStart + 0.45 * run.length)
      spread(run.map((t) => t.text), gapStart, end).forEach((r, k) => out.push(make(run[k], r)))
    } else if (skipRuns > 0 && run.length >= skipRuns) {
      // Several script words with no time to be spoken in: the speaker skipped them.
      stats.inserted -= run.length
      stats.skipped += run.length
    } else if (prev) {
      // No room: share the previous word's span (e.g. "gonna" → "going to").
      const texts = [prev.text, ...run.map((t) => t.text)]
      const spans = spread(texts, prev.start, Math.max(prev.end, gapEnd))
      prev.end = spans[0].end
      prev.script = 'low'
      run.forEach((tk, k) => out.push(make(tk, spans[k + 1])))
    } else if (next) {
      // Script starts with words Whisper missed and the speech starts at 0: share the next word's span.
      const texts = [...run.map((t) => t.text), next.text]
      const spans = spread(texts, next.start, next.end)
      run.forEach((tk, k) => out.push(make(tk, spans[k])))
      next.start = spans[spans.length - 1].start
      next.script = 'low'
    }
  }
  stats.low = out.filter((w) => w.script === 'low').length
  stats.coverage = tokens.length ? Math.round((stats.matched / tokens.length) * 1000) / 1000 : 0
  return { words: out, stats }
}
