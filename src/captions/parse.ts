import { fromJSON, type Transcript, type Word } from '../engine'
import { clampTime, MAX_TEXT_FILE_BYTES, MAX_WORDS } from '../lib/limits'

interface Cue {
  start: number
  end: number
  text: string
  /** WebVTT voice (`<v Name>`), when the cue has one. */
  speaker?: string
}

/** Speaker from a WebVTT voice span at the start of a cue (`<v Name>` or `<v.class Name>`). */
export function voiceOf(raw: string): string | undefined {
  const m = raw.match(/^\s*<v(?:\.[^\s>]*)?\s+([^>]{1,80})>/)
  if (!m) return undefined
  const name = stripTags(m[1]).replace(/\s+/g, ' ').trim()
  return name || undefined
}

/** "00:01:02,345" | "01:02.345" | "1:02:03.4" → seconds */
export function parseTimestamp(ts: string): number {
  // Hours are bounded so a crafted file cannot produce Infinity; the value is clamped by callers.
  const m = ts.trim().match(/^(?:(\d{1,6}):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/)
  // The message never echoes file content (the CLI / MCP server may read files it was pointed at).
  if (!m) throw new Error('Bad timestamp in subtitle file')
  const [, h = '0', mi, s, frac = '0'] = m
  return Number(h) * 3600 + Number(mi) * 60 + Number(s) + Number(frac.padEnd(3, '0')) / 1000
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  lrm: '\u200e',
  rlm: '\u200f',
}

/** Decode one entity body (`amp`, `#38`, `#x26`), or null when it is not a known entity. */
function decodeEntity(body: string): string | null {
  if (body.startsWith('#')) {
    const hex = body[1] === 'x' || body[1] === 'X'
    const digits = body.slice(hex ? 2 : 1)
    if (!digits || !(hex ? /^[0-9a-f]+$/i : /^[0-9]+$/).test(digits)) return null
    const cp = parseInt(digits, hex ? 16 : 10)
    if (!Number.isFinite(cp) || cp <= 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return null
    return String.fromCodePoint(cp)
  }
  return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, body) ? NAMED_ENTITIES[body] : null
}

/**
 * Cue text to plain text in one left-to-right pass: drops `<…>` markup (WebVTT/SRT tags) and
 * `{\…}` ASS override blocks, and decodes entities exactly once, so `&amp;lt;` becomes the
 * literal text `&lt;` rather than `<`. Decoded characters are never re-scanned as markup.
 */
export function stripTags(text: string): string {
  let out = ''
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === '<') {
      const close = text.indexOf('>', i + 1)
      // An unterminated `<` cannot open a tag: drop it so no partial tag survives.
      if (close < 0) {
        i++
        continue
      }
      i = close + 1
      continue
    }
    if (ch === '{' && text[i + 1] === '\\') {
      const close = text.indexOf('}', i + 2)
      if (close >= 0) {
        i = close + 1
        continue
      }
    }
    if (ch === '&') {
      const semi = text.indexOf(';', i + 1)
      if (semi > i + 1 && semi - i <= 12) {
        const decoded = decodeEntity(text.slice(i + 1, semi))
        if (decoded !== null) {
          out += decoded
          i = semi + 1
          continue
        }
      }
    }
    out += ch
    i++
  }
  return out
}

/** Parse SRT or WebVTT cue blocks. */
export function parseCues(input: string): Cue[] {
  const text = input.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '')
  const blocks = text.split(/\n{2,}/)
  const cues: Cue[] = []
  for (const block of blocks) {
    if (cues.length >= MAX_WORDS) break
    const lines = block.split('\n').filter((l) => l.trim() !== '')
    const idx = lines.findIndex((l) => l.includes('-->'))
    if (idx < 0) continue
    const [a, b] = lines[idx].split('-->')
    const start = clampTime(parseTimestamp(a))
    const end = clampTime(parseTimestamp(b.trim().split(/\s+/)[0]))
    const raw = lines.slice(idx + 1).join(' ')
    const body = stripTags(raw).replace(/\s+/g, ' ').trim()
    const speaker = voiceOf(raw)
    if (body && end > start) cues.push({ start, end, text: body, ...(speaker ? { speaker } : {}) })
  }
  return cues
}

const PAUSE_AFTER: [RegExp, number][] = [
  [/[.!?।॥…]["'”’)\]]*$/, 3],
  [/[,;:—–]["'”’)\]]*$/, 1.5],
]

let graphemer: Intl.Segmenter | null | undefined
/** User-perceived characters (a letter with its vowel signs counts once), falling back to code points. */
function graphemes(s: string): number {
  if (graphemer === undefined) graphemer = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null
  if (!graphemer) return [...s].length
  return [...graphemer.segment(s)].length
}

/**
 * Estimate word timings inside one cue: each word gets time in proportion to its length in
 * graphemes (+1 for the space), and a short pause is left after sentence and clause punctuation,
 * where speakers naturally breathe. Good enough for animated captions from SRT / VTT / ASS
 * exports of other tools; re-run transcription for exact timings.
 */
export function estimateWordTimes(cue: Cue): { text: string; start: number; end: number }[] {
  const tokens = cue.text.split(/\s+/).filter(Boolean)
  if (!tokens.length) return []
  const speak = tokens.map((t) => Math.max(1, graphemes(t)) + 1)
  const pause = tokens.map((t, i) => (i === tokens.length - 1 ? 0 : (PAUSE_AFTER.find(([re]) => re.test(t))?.[1] ?? 0)))
  const total = speak.reduce((s, x) => s + x, 0) + pause.reduce((s, x) => s + x, 0)
  const unit = (cue.end - cue.start) / total
  const out: { text: string; start: number; end: number }[] = []
  let t = cue.start
  tokens.forEach((text, i) => {
    const start = t
    t += speak[i] * unit
    out.push({ text, start: round3(start), end: round3(i === tokens.length - 1 ? cue.end : t) })
    t += pause[i] * unit
  })
  return out
}

/** Word timings for a list of cues (estimated unless the cue carries its own). */
export function cuesToWords(cues: (Cue & { words?: { text: string; start: number; end: number }[] })[], idPrefix = 'w'): Word[] {
  const words: Word[] = []
  for (const cue of cues) {
    if (words.length >= MAX_WORDS) break
    for (const w of (cue.words?.length ? cue.words : estimateWordTimes(cue)).slice(0, MAX_WORDS - words.length)) {
      words.push({ id: `${idPrefix}${words.length}`, text: w.text, start: round3(w.start), end: round3(Math.max(w.start, w.end)), ...(cue.speaker ? { speaker: cue.speaker } : {}) })
    }
  }
  return words
}

function round3(x: number): number {
  return Math.round(x * 1000) / 1000
}

// ── ASS / SSA ──────────────────────────────────────────────────────────────

type TimedCue = Cue & { words?: { text: string; start: number; end: number }[] }

/**
 * Parse the [Events] of an .ass / .ssa file (Submagic, CapCut, Aegisub and our own export).
 * Karaoke tags (\k, \kf, \K, \ko) give exact word timings; other override tags are dropped.
 */
export function parseAss(input: string): TimedCue[] {
  const lines = input.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '').split('\n')
  let inEvents = false
  let format = ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text']
  const cues: TimedCue[] = []
  const seen = new Set<string>()
  for (const raw of lines) {
    if (cues.length >= MAX_WORDS) break
    const line = raw.trim()
    if (/^\[.*\]$/.test(line)) {
      inEvents = line.toLowerCase() === '[events]'
      continue
    }
    if (!inEvents) continue
    if (/^format\s*:/i.test(line)) {
      format = line.slice(line.indexOf(':') + 1).split(',').map((f) => f.trim().toLowerCase())
      continue
    }
    if (!/^dialogue\s*:/i.test(line)) continue
    const body = line.slice(line.indexOf(':') + 1)
    const fields: string[] = []
    let rest = body
    for (let i = 0; i < format.length - 1; i++) {
      const c = rest.indexOf(',')
      if (c < 0) break
      fields.push(rest.slice(0, c).trim())
      rest = rest.slice(c + 1)
    }
    fields.push(rest)
    const get = (k: string) => fields[format.indexOf(k)]
    const textField = get('text')
    if (textField === undefined) continue
    let start: number
    let end: number
    try {
      start = clampTime(parseTimestamp(get('start') ?? ''))
      end = clampTime(parseTimestamp(get('end') ?? ''))
    } catch {
      continue
    }
    if (!(end > start)) continue
    const cue = assCue(textField, start, end)
    const key = `${start}|${end}|${cue.text}`
    if (!cue.text || seen.has(key)) continue // layered outline/shadow copies of the same line
    seen.add(key)
    cues.push(cue)
  }
  return cues.sort((a, b) => a.start - b.start)
}

function assCue(text: string, start: number, end: number): TimedCue {
  // Split into karaoke syllables: each override block may set the next syllable's duration.
  const syllables: { cs: number | null; text: string }[] = [{ cs: null, text: '' }]
  let i = 0
  let karaoke = false
  while (i < text.length) {
    if (text[i] === '{') {
      const close = text.indexOf('}', i + 1)
      if (close < 0) {
        i++
        continue
      }
      const block = text.slice(i + 1, close)
      const k = block.match(/\\(?:k|kf|K|ko)(\d+(?:\.\d+)?)/)
      if (k) {
        karaoke = true
        syllables.push({ cs: Number(k[1]), text: '' })
      }
      i = close + 1
      continue
    }
    if (text[i] === '\\' && /[Nnh]/.test(text[i + 1] ?? '')) {
      syllables[syllables.length - 1].text += ' '
      i += 2
      continue
    }
    syllables[syllables.length - 1].text += text[i]
    i++
  }
  const clean = (s: string) => stripTags(s)
  const plain = clean(syllables.map((s) => s.text).join('')).replace(/\s+/g, ' ').trim()
  if (!karaoke) return { start, end, text: plain }
  const words: { text: string; start: number; end: number }[] = []
  let t = start
  let cur: { text: string; start: number; end: number } | null = null
  for (const s of syllables) {
    const dur = s.cs == null ? 0 : s.cs / 100
    const parts = clean(s.text).split(/(\s+)/)
    for (const part of parts) {
      if (!part) continue
      if (/^\s+$/.test(part)) {
        if (cur) words.push(cur)
        cur = null
        continue
      }
      if (!cur) cur = { text: part, start: t, end: Math.min(end, t + dur) }
      else {
        cur.text += part
        cur.end = Math.min(end, t + dur)
      }
    }
    t += dur
  }
  if (cur) words.push(cur)
  // Karaoke that does not cover the line (or overruns it) is not trustworthy: estimate instead.
  const ok = words.length > 0 && words.every((w) => w.end >= w.start && w.start < end)
  return { start, end, text: plain, words: ok ? words.map((w) => ({ ...w, start: round3(w.start), end: round3(w.end) })) : undefined }
}

// ── CapCut draft JSON ──────────────────────────────────────────────────────

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

/** True for a CapCut / JianYing project file (draft_content.json / draft_info.json). */
export function isCapCutDraft(doc: unknown): boolean {
  return isObj(doc) && isObj(doc.materials) && Array.isArray(doc.tracks)
}

function capcutText(content: unknown): string {
  if (typeof content !== 'string') return ''
  const c = content.trim()
  if (c.startsWith('{')) {
    try {
      const j = JSON.parse(c) as { text?: unknown }
      if (typeof j.text === 'string') return j.text
    } catch {
      /* fall through to rich text */
    }
  }
  // Older drafts: <font ...><color=...><size=...>[Hello world]</size></color></font>
  const plain = stripTags(c)
  const bracket = plain.match(/^\s*\[([\s\S]*)\]\s*$/)
  return bracket ? bracket[1] : plain
}

/**
 * Text clips from a CapCut draft: every segment on a text track, timed by its target range
 * (microseconds). Auto-caption clips carry per-word times (ms, relative to the clip); others
 * are estimated.
 */
export function parseCapCut(doc: unknown): TimedCue[] {
  if (!isCapCutDraft(doc)) throw new Error('Not a CapCut draft')
  const d = doc as { materials: Record<string, unknown>; tracks: unknown[] }
  const texts = new Map<string, Record<string, unknown>>()
  for (const m of Array.isArray(d.materials.texts) ? d.materials.texts : []) if (isObj(m) && typeof m.id === 'string') texts.set(m.id, m)
  const cues: TimedCue[] = []
  for (const track of d.tracks) {
    if (!isObj(track) || track.type !== 'text' || !Array.isArray(track.segments)) continue
    for (const seg of track.segments) {
      if (!isObj(seg) || typeof seg.material_id !== 'string' || !isObj(seg.target_timerange)) continue
      const mat = texts.get(seg.material_id)
      const tr = seg.target_timerange
      if (!mat || typeof tr.start !== 'number' || typeof tr.duration !== 'number' || !(tr.duration > 0) || tr.start < 0) continue
      // Microseconds from an untrusted file: clamp so 1e308 cannot become Infinity downstream.
      const start = round3(clampTime(tr.start / 1e6))
      const end = round3(clampTime((tr.start + tr.duration) / 1e6))
      const text = capcutText(mat.content).replace(/\s+/g, ' ').trim()
      if (!text || !(end > start) || cues.length >= MAX_WORDS) continue
      cues.push({ start, end, text, words: capcutWords(mat.words, start, end) })
    }
  }
  if (!cues.length) throw new Error('No captions found in this CapCut project')
  return cues.sort((a, b) => a.start - b.start)
}

function capcutWords(w: unknown, start: number, end: number): TimedCue['words'] {
  if (!isObj(w) || !Array.isArray(w.text) || !Array.isArray(w.start_time) || !Array.isArray(w.end_time)) return undefined
  const n = w.text.length
  if (!n || w.start_time.length !== n || w.end_time.length !== n) return undefined
  const out: NonNullable<TimedCue['words']> = []
  const dur = end - start
  for (let i = 0; i < n; i++) {
    const text = typeof w.text[i] === 'string' ? (w.text[i] as string).trim() : ''
    const a = Number(w.start_time[i]) / 1000
    const b = Number(w.end_time[i]) / 1000
    if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return undefined
    if (!text) continue
    // Relative to the clip when the values fit inside it, absolute otherwise.
    const rel = b <= dur + 0.05
    const s = rel ? start + a : a
    const e = rel ? start + b : b
    if (s < start - 0.05 || e > end + 0.05) return undefined
    out.push({ text, start: round3(Math.max(start, s)), end: round3(Math.min(end, e)) })
  }
  return out.length ? out : undefined
}

/** Guess the caption language from its script (Bengali, Devanagari), else English. */
export function guessLanguage(text: string): string {
  const bn = (text.match(/[\u0980-\u09FF]/g) ?? []).length
  const hi = (text.match(/[\u0900-\u097F]/g) ?? []).length
  const latin = (text.match(/[A-Za-z]/g) ?? []).length
  if (bn > latin && bn >= hi) return 'bn'
  if (hi > latin) return 'hi'
  return 'en'
}

/** Caption file extensions we can import. */
export const CAPTION_EXTENSIONS = ['.srt', '.vtt', '.ass', '.ssa', '.json'] as const

/** Import an .srt / .vtt / .ass / .ssa / OpenCaptions .json / CapCut draft .json file into a transcript. */
export function importTranscript(fileName: string, content: string, durationSec: number): Transcript {
  if (content.length > MAX_TEXT_FILE_BYTES) throw new Error('Caption file is too large')
  const lower = fileName.toLowerCase()
  let cues: TimedCue[]
  if (lower.endsWith('.json')) {
    let doc: unknown
    try {
      doc = JSON.parse(content)
    } catch {
      throw new Error('This .json file is not valid JSON')
    }
    if (isCapCutDraft(doc)) cues = parseCapCut(doc)
    else {
      const parsed = fromJSON(content)
      return { ...parsed.transcript, durationSec: clampTime(parsed.transcript.durationSec || durationSec) }
    }
  } else if (lower.endsWith('.ass') || lower.endsWith('.ssa') || /^\s*\[script info\]/i.test(content.replace(/^\uFEFF/, ''))) {
    cues = parseAss(content)
  } else {
    cues = parseCues(content)
  }
  if (!cues.length) throw new Error('No captions found in file')
  const words = cuesToWords(cues)
  return {
    language: guessLanguage(cues.map((c) => c.text).join(' ')),
    words,
    durationSec: clampTime(Math.max(durationSec, cues[cues.length - 1].end)),
  }
}
