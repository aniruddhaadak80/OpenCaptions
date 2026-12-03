import { fromJSON, type Transcript, type Word } from '../engine'

interface Cue {
  start: number
  end: number
  text: string
}

/** "00:01:02,345" | "01:02.345" | "1:02:03.4" → seconds */
export function parseTimestamp(ts: string): number {
  const m = ts.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/)
  if (!m) throw new Error(`Bad timestamp: ${ts}`)
  const [, h = '0', mi, s, frac = '0'] = m
  return Number(h) * 3600 + Number(mi) * 60 + Number(s) + Number(frac.padEnd(3, '0')) / 1000
}

function stripTags(text: string): string {
  return text
    .replace(/<[^>]+>/g, '')
    .replace(/\{\\[^}]*\}/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
}

/** Parse SRT or WebVTT cue blocks. */
export function parseCues(input: string): Cue[] {
  const text = input.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '')
  const blocks = text.split(/\n{2,}/)
  const cues: Cue[] = []
  for (const block of blocks) {
    const lines = block.split('\n').filter((l) => l.trim() !== '')
    const idx = lines.findIndex((l) => l.includes('-->'))
    if (idx < 0) continue
    const [a, b] = lines[idx].split('-->')
    const start = parseTimestamp(a)
    const end = parseTimestamp(b.trim().split(/\s+/)[0])
    const body = stripTags(lines.slice(idx + 1).join(' ')).replace(/\s+/g, ' ').trim()
    if (body && end > start) cues.push({ start, end, text: body })
  }
  return cues
}

/**
 * Spread each cue's duration over its words, weighted by character length.
 * Gives usable word-level timing for imported subtitles.
 */
export function cuesToWords(cues: Cue[], idPrefix = 'w'): Word[] {
  const words: Word[] = []
  for (const cue of cues) {
    const tokens = cue.text.split(' ').filter(Boolean)
    const weights = tokens.map((t) => Math.max(1, t.length) + 1)
    const total = weights.reduce((s, x) => s + x, 0)
    let t = cue.start
    tokens.forEach((tok, i) => {
      const dur = ((cue.end - cue.start) * weights[i]) / total
      words.push({ id: `${idPrefix}${words.length}`, text: tok, start: round3(t), end: round3(t + dur) })
      t += dur
    })
  }
  return words
}

function round3(x: number): number {
  return Math.round(x * 1000) / 1000
}

/** Import an .srt / .vtt / OpenCaptions .json file into a transcript. */
export function importTranscript(fileName: string, content: string, durationSec: number): Transcript {
  const lower = fileName.toLowerCase()
  if (lower.endsWith('.json')) {
    const doc = fromJSON(content)
    return { ...doc.transcript, durationSec: doc.transcript.durationSec || durationSec }
  }
  const cues = parseCues(content)
  if (!cues.length) throw new Error('No captions found in file')
  return {
    language: 'en',
    words: cuesToWords(cues),
    durationSec: Math.max(durationSec, cues[cues.length - 1].end),
  }
}
