import { regroupWords, type RegroupOptions } from './regroup'
import { MAX_MEDIA_SEC, MAX_PAGES, MAX_TEXT_FILE_BYTES, MAX_WORDS } from '../lib/limits'
import type { CaptionPage, Transcript, Word } from './types'

type CaptionSource = Transcript | readonly CaptionPage[]

function toPages(src: CaptionSource, regroup?: RegroupOptions): readonly CaptionPage[] {
  if (Array.isArray(src)) return src as readonly CaptionPage[]
  const t = src as Transcript
  return regroupWords(t.words, { language: t.language, ...regroup })
}

function pad(n: number, width = 2): string {
  return String(n).padStart(width, '0')
}

/** 3661.5 -> "01:01:01,500" (SRT) or "01:01:01.500" (VTT). */
export function formatTimestamp(sec: number, sep: ',' | '.' = ','): string {
  const ms = Math.max(0, Math.round(sec * 1000))
  const h = Math.floor(ms / 3_600_000)
  const m = Math.floor((ms % 3_600_000) / 60_000)
  const s = Math.floor((ms % 60_000) / 1000)
  return `${pad(h)}:${pad(m)}:${pad(s)}${sep}${pad(ms % 1000, 3)}`
}

/** 3661.5 -> "1:01:01.50" (ASS uses centiseconds). */
export function formatAssTime(sec: number): string {
  const cs = Math.max(0, Math.round(sec * 100))
  const h = Math.floor(cs / 360_000)
  const m = Math.floor((cs % 360_000) / 6000)
  const s = Math.floor((cs % 6000) / 100)
  return `${h}:${pad(m)}:${pad(s)}.${pad(cs % 100)}`
}

const LINE_BREAK = /\r\n|\r|\n/

/**
 * Caption text as a cue body: no blank lines (a blank line ends an SRT/VTT cue) and no `-->`
 * (a line containing it is read as a new timing line), so edited text can never split or forge cues.
 */
function cueBody(text: string): string {
  return text
    .split(LINE_BREAK)
    .map((l) => l.trim().replace(/-{2,}>/g, '->'))
    .filter(Boolean)
    .join('\n')
}

/** One word on one line, for inline-timestamp VTT. */
function cueWord(text: string): string {
  return cueBody(text).replace(/\n/g, ' ')
}

/** Speaker of a caption page (its first word's), if any. */
export function pageSpeakerName(p: CaptionPage): string | undefined {
  const s = p.words[0]?.speaker?.trim()
  return s || undefined
}

export interface SrtOptions {
  /** Prefix "Name: " on the first cue of every speaker turn. */
  speakers?: boolean
}

export function toSRT(src: CaptionSource, regroup?: RegroupOptions, opts: SrtOptions = {}): string {
  let last: string | undefined
  return (
    toPages(src, regroup)
      .map((p, i) => {
        const who = opts.speakers ? pageSpeakerName(p) : undefined
        const label = who && who !== last ? `${cueWord(who)}: ` : ''
        if (opts.speakers) last = who
        return `${i + 1}\n${formatTimestamp(p.start)} --> ${formatTimestamp(p.end)}\n${label}${cueBody(p.text)}\n`
      })
      .join('\n')
  )
}

function escapeVtt(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

export interface VttOptions {
  /** Add inline `<00:00:01.200>` word timestamps (karaoke-style highlighting in players that support it). */
  wordTimestamps?: boolean
  regroup?: RegroupOptions
  /** Wrap each cue in a WebVTT voice span: `<v Name>…</v>`. */
  speakers?: boolean
}

/** A voice annotation may not contain line breaks or `>`; escape it like cue text. */
function vttVoice(name: string): string {
  return escapeVtt(name.replace(/[\r\n]+/g, ' ').trim())
}

export function toVTT(src: CaptionSource, opts: VttOptions = {}): string {
  const cues = toPages(src, opts.regroup).map((p) => {
    const body = opts.wordTimestamps
      ? p.lines
          .map((line) =>
            line
              .map((w, i) =>
                i === 0 && w.start <= p.start
                  ? escapeVtt(cueWord(w.text))
                  : `<${formatTimestamp(w.start, '.')}>${escapeVtt(cueWord(w.text))}`,
              )
              .join(' '),
          )
          .join('\n')
      : escapeVtt(cueBody(p.text))
    const who = opts.speakers ? pageSpeakerName(p) : undefined
    const voiced = who ? `<v ${vttVoice(who)}>${body}</v>` : body
    return `${formatTimestamp(p.start, '.')} --> ${formatTimestamp(p.end, '.')}\n${voiced}`
  })
  return `WEBVTT\n\n${cues.join('\n\n')}\n`
}

/** "#FFD400" (or "#FFD400CC" with alpha) -> ASS "&H0000D4FF" (&HAABBGGRR). */
export function hexToAssColor(hex: string): string {
  const h = hex.replace('#', '')
  const r = h.slice(0, 2)
  const g = h.slice(2, 4)
  const b = h.slice(4, 6)
  // ASS alpha is inverted: 00 = opaque.
  const a = h.length >= 8 ? (255 - parseInt(h.slice(6, 8), 16)).toString(16).padStart(2, '0') : '00'
  return `&H${a}${b}${g}${r}`.toUpperCase()
}

export interface AssOptions {
  playResX?: number
  playResY?: number
  fontName?: string
  fontSize?: number
  /** Colour of the word being / already spoken (karaoke highlight). */
  highlightColor?: string
  /** Colour of words not yet spoken. */
  baseColor?: string
  outlineColor?: string
  outline?: number
  shadow?: number
  bold?: boolean
  /** Numpad alignment, 2 = bottom centre, 5 = middle centre (default 2). */
  alignment?: number
  /** Distance from the bottom edge in pixels (default 25% of height, clear of Shorts UI). */
  marginV?: number
  uppercase?: boolean
  /** `\k` switches each word instantly (default); `\kf` sweeps it. */
  karaoke?: 'k' | 'kf' | 'none'
  regroup?: RegroupOptions
  title?: string
  /**
   * Speaker names go in each Dialogue's Name field. A speaker with colours gets its own style
   * (a copy of Default with those colours).
   */
  speakers?: { name: string; highlightColor?: string; baseColor?: string }[]
}

/** ASS style / actor names can't hold commas or line breaks. */
function assName(s: string): string {
  return s.replace(/[,\r\n]+\s*/g, ' ').trim()
}

function escapeAss(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\{/g, '(').replace(/\}/g, ')').replace(/\r\n|\r|\n/g, '\\N')
}

/** Advanced SubStation Alpha with per-word karaoke tags, sized for 9:16 by default. */
export function toASS(src: CaptionSource, opts: AssOptions = {}): string {
  const W = opts.playResX ?? 1080
  const H = opts.playResY ?? 1920
  const fontSize = opts.fontSize ?? Math.round(H * 0.045)
  const primary = hexToAssColor(opts.highlightColor ?? '#FFD400')
  const secondary = hexToAssColor(opts.baseColor ?? '#FFFFFF')
  const outlineC = hexToAssColor(opts.outlineColor ?? '#000000')
  const back = '&H80000000'
  const tag = opts.karaoke ?? 'k'
  const marginV = opts.marginV ?? Math.round(H * 0.25)
  const styleLine = (name: string, prim: string, sec: string) =>
    [
      name, opts.fontName ?? 'Montserrat', fontSize, prim, sec, outlineC, back,
      opts.bold === false ? 0 : -1, 0, 0, 0, 100, 100, 0, 0, 1, opts.outline ?? 6, opts.shadow ?? 0,
      opts.alignment ?? 2, 60, 60, marginV, 1,
    ].join(',')
  const style = styleLine('Default', primary, secondary)
  // One style per coloured speaker: S1, S2, ... (names are free text, so they stay in the Name field).
  const speakerStyle = new Map<string, string>()
  const speakerStyles: string[] = []
  for (const sp of opts.speakers ?? []) {
    if (!sp.highlightColor && !sp.baseColor) continue
    const id = `S${speakerStyles.length + 1}`
    speakerStyle.set(sp.name, id)
    speakerStyles.push(`Style: ${styleLine(id, sp.highlightColor ? hexToAssColor(sp.highlightColor) : primary, sp.baseColor ? hexToAssColor(sp.baseColor) : secondary)}`)
  }
  const named = !!opts.speakers

  const events = toPages(src, opts.regroup).map((p) => {
    const textOf = (s: string) => escapeAss(opts.uppercase ? s.toUpperCase() : s.trim())
    let body: string
    if (tag === 'none') {
      body = p.lines.map((l) => l.map((w) => textOf(w.text)).join(' ')).join('\\N')
    } else {
      // Each word's \k duration runs until the next word starts, so highlights stay in sync with gaps.
      const flat = p.words
      const lead = Math.max(0, Math.round((flat[0].start - p.start) * 100))
      let idx = 0
      body =
        (lead > 0 ? `{\\${tag}${lead}}` : '') +
        p.lines
          .map((l) =>
            l
              .map((w) => {
                const next = flat[idx + 1]
                const until = next ? next.start : p.end
                idx++
                const cs = Math.max(1, Math.round((until - w.start) * 100))
                return `{\\${tag}${cs}}${textOf(w.text)}`
              })
              .join(' '),
          )
          .join('\\N')
    }
    const who = named ? pageSpeakerName(p) : undefined
    const styleName = (who && speakerStyle.get(who)) ?? 'Default'
    return `Dialogue: 0,${formatAssTime(p.start)},${formatAssTime(p.end)},${styleName},${who ? assName(who) : ''},0,0,0,,${body}`
  })

  return [
    '[Script Info]',
    // One line only: a newline in a project name must not start a new [Section] or Style.
    `Title: ${(opts.title ?? 'OpenCaptions').replace(/[\r\n]+/g, ' ')}`,
    'ScriptType: v4.00+',
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    `PlayResX: ${W}`,
    `PlayResY: ${H}`,
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: ${style}`,
    ...speakerStyles,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events,
    '',
  ].join('\n')
}

export interface JsonExport {
  version: 1
  generator: 'OpenCaptions'
  transcript: Transcript
  pages?: CaptionPage[]
  /** Speakers in order of appearance (word.speaker holds the name). */
  speakers?: { name: string; color?: string }[]
}

export function toJSON(transcript: Transcript, pages?: readonly CaptionPage[], space = 2, speakers?: readonly { name: string; color?: string }[]): string {
  const doc: JsonExport = { version: 1, generator: 'OpenCaptions', transcript, ...(pages ? { pages: [...pages] } : {}), ...(speakers?.length ? { speakers: [...speakers] } : {}) }
  return JSON.stringify(doc, null, space)
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
/** Imported times are clamped to MAX_MEDIA_SEC (see src/lib/limits). */
const time = (v: number): number => (v > 0 ? Math.min(v, MAX_MEDIA_SEC) : 0)

/** One word from an untrusted file, or null when it is not usable. Unknown keys are dropped. */
function readWord(v: unknown, i: number): Word | null {
  if (!isObj(v) || typeof v.text !== 'string' || !finite(v.start) || !finite(v.end)) return null
  const start = time(v.start)
  const w: Word = {
    id: typeof v.id === 'string' && v.id ? v.id.slice(0, 64) : `w${i}`,
    text: v.text.slice(0, 500),
    start,
    end: Math.max(start, time(v.end)),
  }
  if (finite(v.confidence)) w.confidence = v.confidence
  if (typeof v.isFiller === 'boolean') w.isFiller = v.isFiller
  if (typeof v.speaker === 'string' && v.speaker.trim()) w.speaker = v.speaker.trim().slice(0, 64)
  return w
}

const readWords = (v: unknown): Word[] | null =>
  Array.isArray(v) ? v.slice(0, MAX_WORDS).flatMap((x, i) => readWord(x, i) ?? []) : null

function readPage(v: unknown, i: number): CaptionPage | null {
  if (!isObj(v) || !Array.isArray(v.lines)) return null
  const lines = v.lines.map((l) => readWords(l) ?? [])
  const words = lines.flat()
  if (!words.length) return null
  const start = finite(v.start) ? Math.max(0, v.start) : words[0].start
  const end = finite(v.end) ? Math.max(start, v.end) : words[words.length - 1].end
  return {
    id: typeof v.id === 'string' && v.id ? v.id.slice(0, 64) : `p${i}`,
    start,
    end,
    text: typeof v.text === 'string' ? v.text : lines.map((l) => l.map((w) => w.text).join(' ')).join('\n'),
    lines,
    words,
  }
}

/**
 * Parse a document produced by toJSON. The file is untrusted (users import .json files), so every
 * word and page is validated and rebuilt: anything malformed is dropped, never passed on.
 */
export function fromJSON(json: string): JsonExport {
  if (json.length > MAX_TEXT_FILE_BYTES) throw new Error('Not an OpenCaptions JSON file (too large)')
  let doc: unknown
  try {
    doc = JSON.parse(json)
  } catch {
    // Never echo the file: JSON.parse messages quote its content.
    throw new Error('Not an OpenCaptions JSON file')
  }
  const t = isObj(doc) ? doc.transcript : undefined
  const words = isObj(t) ? readWords(t.words) : null
  if (!isObj(t) || !words) throw new Error('Not an OpenCaptions JSON file')
  const transcript: Transcript = {
    language: typeof t.language === 'string' && /^[A-Za-z-]{1,16}$/.test(t.language) ? t.language : 'en',
    words,
    durationSec: finite(t.durationSec) ? time(t.durationSec) : 0,
  }
  const pages = isObj(doc) && Array.isArray(doc.pages) ? doc.pages.slice(0, MAX_PAGES).flatMap((p, i) => readPage(p, i) ?? []) : undefined
  const speakers =
    isObj(doc) && Array.isArray(doc.speakers)
      ? doc.speakers.flatMap((s) =>
          isObj(s) && typeof s.name === 'string' && s.name.trim()
            ? [{ name: s.name.trim().slice(0, 64), ...(typeof s.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(s.color) ? { color: s.color } : {}) }]
            : [],
        ).slice(0, 64)
      : []
  return { version: 1, generator: 'OpenCaptions', transcript, pages, ...(speakers.length ? { speakers } : {}) }
}
