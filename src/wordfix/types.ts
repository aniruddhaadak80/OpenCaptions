/**
 * AI word fix: a retyped word or short phrase whose audio was regenerated (in the speaker's own
 * voice, on-device) or bleeped. Each fix is stored on the project with the patch audio itself, so
 * the preview, the export, saved projects and .ocproj files all carry the same sound.
 *
 * Pure and worker-safe; no DOM.
 */

export type WordFixKind = 'voice' | 'beep'
/** Which engine wrote a voice patch. `test` is the synthetic e2e / unit-test voice. */
export type WordFixEngine = 'chatterbox' | 'test'

export interface WordFix {
  id: string
  /** Source-time span the patch replaces (the original words, plus any pause it borrowed). */
  start: number
  end: number
  /** Where the new speech sits inside [start, end] (source time). The new words are timed here. */
  voiceStart: number
  voiceEnd: number
  /** What the words say now / said before. */
  text: string
  original: string
  kind: WordFixKind
  engine?: WordFixEngine
  /** Patch audio covering exactly [start, end]: mono PCM16 little-endian, base64, at `sampleRate`. */
  pcm: string
  sampleRate: number
  createdAt: number
}

/** Longest stretch one fix may replace, seconds. */
export const MAX_FIX_SEC = 8
/** Fixes per project. */
export const MAX_FIXES = 64
/** Most words one fix may replace / most characters of retyped text. */
export const MAX_FIX_WORDS = 8
export const MAX_FIX_CHARS = 120
/** Sample rate patches are stored at (Chatterbox's native rate). */
export const PATCH_RATE = 24000
const MIN_RATE = 8000
const MAX_RATE = 48000
/** Base64 length of the largest allowed patch (MAX_FIX_SEC at MAX_RATE, 16-bit). */
export const MAX_PCM_B64 = Math.ceil((MAX_FIX_SEC * MAX_RATE * 2) / 3) * 4 + 8

/** Crossfade length at each edge of a patch (ms), clamped to 20–40 ms. */
export const CROSSFADE_MS = 30
export function crossfadeSec(ms = CROSSFADE_MS): number {
  return Math.min(40, Math.max(20, Number.isFinite(ms) ? ms : CROSSFADE_MS)) / 1000
}

// ── PCM16 <-> base64 ───────────────────────────────────────────────────

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const B64_INDEX = (() => {
  const m = new Int16Array(128).fill(-1)
  for (let i = 0; i < B64.length; i++) m[B64.charCodeAt(i)] = i
  return m
})()
const B64_RE = /^[A-Za-z0-9+/]*={0,2}$/

function bytesToB64(bytes: Uint8Array): string {
  let out = ''
  let i = 0
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2]
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63]
  }
  const rest = bytes.length - i
  if (rest === 1) {
    const n = bytes[i] << 16
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + '=='
  } else if (rest === 2) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8)
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + '='
  }
  return out
}

function b64ToBytes(s: string): Uint8Array | null {
  if (s.length % 4 !== 0 || !B64_RE.test(s)) return null
  const pad = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0
  const out = new Uint8Array((s.length / 4) * 3 - pad)
  let o = 0
  for (let i = 0; i < s.length; i += 4) {
    const a = B64_INDEX[s.charCodeAt(i)]
    const b = B64_INDEX[s.charCodeAt(i + 1)]
    const c = s[i + 2] === '=' ? 0 : B64_INDEX[s.charCodeAt(i + 2)]
    const d = s[i + 3] === '=' ? 0 : B64_INDEX[s.charCodeAt(i + 3)]
    const n = (a << 18) | (b << 12) | (c << 6) | d
    if (o < out.length) out[o++] = (n >> 16) & 255
    if (o < out.length) out[o++] = (n >> 8) & 255
    if (o < out.length) out[o++] = n & 255
  }
  return out
}

/** Float samples (clipped to ±1) as base64 PCM16 little-endian. */
export function encodePcm16(x: Float32Array): string {
  const bytes = new Uint8Array(x.length * 2)
  const view = new DataView(bytes.buffer)
  for (let i = 0; i < x.length; i++) {
    const v = Math.max(-1, Math.min(1, Number.isFinite(x[i]) ? x[i] : 0))
    view.setInt16(i * 2, Math.round(v < 0 ? v * 32768 : v * 32767), true)
  }
  return bytesToB64(bytes)
}

/** base64 PCM16 back to floats; null when the string is not valid base64 of whole samples. */
export function decodePcm16(s: string): Float32Array | null {
  const bytes = b64ToBytes(s)
  if (!bytes || bytes.length % 2 !== 0) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const out = new Float32Array(bytes.length / 2)
  for (let i = 0; i < out.length; i++) {
    const v = view.getInt16(i * 2, true)
    out[i] = v < 0 ? v / 32768 : v / 32767
  }
  return out
}

// ── validation (untrusted project JSON: .ocproj files and IndexedDB) ───

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
/** Control characters (C0 except tab, DEL, C1) never belong in caption text. */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000a-\u001f\u007f-\u009f]/g
const cleanText = (v: unknown, max: number): string | null => (typeof v === 'string' ? v.replace(CONTROL, ' ').slice(0, max) : null)

/** One fix, validated: every number finite and in range, the PCM decodable and as long as the span. */
export function sanitizeWordFix(v: unknown, maxTime = 24 * 3600): WordFix | null {
  if (!isObj(v)) return null
  const { id, start, end, voiceStart, voiceEnd, kind, engine, pcm, sampleRate, createdAt } = v
  if (typeof id !== 'string' || !ID_RE.test(id)) return null
  if (!finite(start) || !finite(end) || start < 0 || end > maxTime || !(end > start) || end - start > MAX_FIX_SEC + 1e-6) return null
  if (!finite(voiceStart) || !finite(voiceEnd) || voiceStart < start - 1e-6 || voiceEnd > end + 1e-6 || voiceEnd < voiceStart) return null
  if (kind !== 'voice' && kind !== 'beep') return null
  if (engine !== undefined && engine !== 'chatterbox' && engine !== 'test') return null
  if (!finite(sampleRate) || !Number.isInteger(sampleRate) || sampleRate < MIN_RATE || sampleRate > MAX_RATE) return null
  if (typeof pcm !== 'string' || pcm.length > MAX_PCM_B64) return null
  const data = decodePcm16(pcm)
  if (!data) return null
  // The patch must cover the span (± 20 ms of rounding).
  if (Math.abs(data.length / sampleRate - (end - start)) > 0.02) return null
  const text = cleanText(v.text, MAX_FIX_CHARS)
  const original = cleanText(v.original, 500)
  if (text === null || original === null || !text.trim()) return null
  const fix: WordFix = {
    id,
    start,
    end,
    voiceStart: Math.max(start, voiceStart),
    voiceEnd: Math.min(end, voiceEnd),
    text,
    original,
    kind,
    pcm,
    sampleRate,
    createdAt: finite(createdAt) && createdAt >= 0 ? createdAt : 0,
  }
  if (engine) fix.engine = engine
  return fix
}

/** A list of fixes: invalid entries dropped, overlaps resolved (the newest wins), capped, sorted. */
export function sanitizeWordFixes(v: unknown, maxTime?: number): WordFix[] {
  if (!Array.isArray(v)) return []
  const fixes = v.slice(0, MAX_FIXES * 4).flatMap((f) => sanitizeWordFix(f, maxTime) ?? [])
  const ids = new Set<string>()
  const kept: WordFix[] = []
  for (const f of [...fixes].sort((a, b) => b.createdAt - a.createdAt)) {
    if (ids.has(f.id) || kept.some((k) => f.start < k.end && k.start < f.end)) continue
    ids.add(f.id)
    kept.push(f)
    if (kept.length >= MAX_FIXES) break
  }
  return kept.sort((a, b) => a.start - b.start)
}

/** The project's fixes (missing → none). */
export function wordFixesOf(p: { wordFixes?: readonly WordFix[] | null }): readonly WordFix[] {
  return Array.isArray(p.wordFixes) ? p.wordFixes : []
}

/** Does any fix use an AI-generated voice? (Content Credentials, "AI voice" label.) */
export function hasAiVoiceFix(p: { wordFixes?: readonly WordFix[] | null }): boolean {
  return wordFixesOf(p).some((f) => f.kind === 'voice')
}
