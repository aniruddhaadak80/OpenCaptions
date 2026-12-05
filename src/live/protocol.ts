/**
 * Messages from the live control tab to caption overlays. The same JSON travels over a
 * BroadcastChannel (other tabs and pop-out windows of this browser) and over the local WebSocket
 * relay started by `npx opencaptions live` (for OBS, whose browser source is a separate browser).
 * Every receiver treats the payload as untrusted: `parseLiveMessage` accepts only this exact
 * shape with bounded sizes, and overlays draw text on a canvas, never as HTML.
 */
import { isRecord } from '../lib/worker-message'

export const LIVE_APP = 'opencaptions-live'
export const LIVE_VERSION = 1
export const MAX_WORDS = 80
export const MAX_WORD_CHARS = 64
export const MAX_TRANSLATION_CHARS = 400
export const DEFAULT_ROOM = 'main'

/** A word timed relative to the moment the message was sent (seconds; negative = already shown). */
export interface WireWord {
  text: string
  start: number
  end: number
  final: boolean
}

export interface LiveCaptionsMessage {
  app: typeof LIVE_APP
  v: typeof LIVE_VERSION
  type: 'captions'
  room: string
  seq: number
  styleId: string
  /** Whisper code of the spoken language ('' when unknown). */
  language: string
  words: WireWord[]
  translation: { text: string; language: string } | null
  positionY: number
  scale: number
  latencyMs: number | null
}

export interface LiveClearMessage {
  app: typeof LIVE_APP
  v: typeof LIVE_VERSION
  type: 'clear'
  room: string
  seq: number
}

export type LiveMessage = LiveCaptionsMessage | LiveClearMessage

const ROOM_RE = /^[a-z0-9-]{1,32}$/
const ID_RE = /^[a-z0-9-]{1,40}$/
const LANG_RE = /^([a-z]{2,3}(-[a-z0-9]{2,8})?)?$/i

export function isValidRoom(room: unknown): room is string {
  return typeof room === 'string' && ROOM_RE.test(room)
}

const finite = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi

function parseWord(v: unknown): WireWord | null {
  if (!isRecord(v)) return null
  const { text, start, end, final } = v
  if (typeof text !== 'string' || text.length === 0 || text.length > MAX_WORD_CHARS) return null
  if (!finite(start, -600, 600) || !finite(end, -600, 600) || end < start) return null
  if (typeof final !== 'boolean') return null
  return { text, start, end, final }
}

/** The message, or null when it is not a well-formed OpenCaptions live message. */
export function parseLiveMessage(data: unknown): LiveMessage | null {
  let v = data
  if (typeof v === 'string') {
    if (v.length > 64 * 1024) return null
    try {
      v = JSON.parse(v)
    } catch {
      return null
    }
  }
  if (!isRecord(v) || v.app !== LIVE_APP || v.v !== LIVE_VERSION) return null
  if (!isValidRoom(v.room) || !finite(v.seq, 0, Number.MAX_SAFE_INTEGER)) return null
  if (v.type === 'clear') return { app: LIVE_APP, v: LIVE_VERSION, type: 'clear', room: v.room, seq: v.seq }
  if (v.type !== 'captions') return null
  if (typeof v.styleId !== 'string' || !ID_RE.test(v.styleId)) return null
  if (typeof v.language !== 'string' || !LANG_RE.test(v.language)) return null
  if (!Array.isArray(v.words) || v.words.length > MAX_WORDS) return null
  const words: WireWord[] = []
  for (const w of v.words) {
    const p = parseWord(w)
    if (!p) return null
    words.push(p)
  }
  let translation: LiveCaptionsMessage['translation'] = null
  if (v.translation != null) {
    const tr = v.translation
    if (!isRecord(tr) || typeof tr.text !== 'string' || tr.text.length > MAX_TRANSLATION_CHARS) return null
    if (typeof tr.language !== 'string' || !LANG_RE.test(tr.language)) return null
    translation = { text: tr.text, language: tr.language }
  }
  if (!finite(v.positionY, 0, 1) || !finite(v.scale, 0.3, 3)) return null
  if (v.latencyMs !== null && !finite(v.latencyMs, 0, 600_000)) return null
  return {
    app: LIVE_APP,
    v: LIVE_VERSION,
    type: 'captions',
    room: v.room,
    seq: v.seq,
    styleId: v.styleId,
    language: v.language,
    words,
    translation,
    positionY: v.positionY,
    scale: v.scale,
    latencyMs: v.latencyMs as number | null,
  }
}

/** BroadcastChannel name for a room. */
export function channelName(room: string): string {
  return `${LIVE_APP}:${room}`
}

/** Words in a clock's seconds → wire words relative to `now`, trimmed to the limits. */
export function toWire(words: readonly { text: string; start: number; end: number; final: boolean }[], now: number): WireWord[] {
  return words.slice(-MAX_WORDS).map((w) => ({
    text: w.text.slice(0, MAX_WORD_CHARS),
    start: Math.round((w.start - now) * 1000) / 1000,
    end: Math.round((w.end - now) * 1000) / 1000,
    final: w.final,
  }))
}

/** Wire words → the receiver's clock. */
export function fromWire(words: readonly WireWord[], now: number): { id: string; text: string; start: number; end: number; final: boolean }[] {
  return words.map((w, i) => ({ id: `o${i}`, text: w.text, start: now + w.start, end: now + w.end, final: w.final }))
}
