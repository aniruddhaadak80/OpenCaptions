/**
 * Every message the extension's parts send each other, and guards that check them on arrival.
 * chrome.runtime messages only ever come from this extension's own pages and the content script
 * it injected, but each receiver still validates the shape (and the sender, see isOwnSender)
 * before acting, so a confused or compromised page context cannot drive the others.
 */
import type { Word } from '../../../../src/engine/types'
import { sanitizeSettings, type ExtensionSettings } from './settings'

export type CaptureState = 'idle' | 'starting' | 'loading' | 'listening' | 'error'

export interface CaptureStatus {
  state: CaptureState
  /** 0..1 while the model downloads. */
  progress?: number
  /** Detected or chosen language once known. */
  language?: string
  /** Device Whisper runs on. */
  device?: 'webgpu' | 'wasm'
  /** i18n message key of an error (see _locales), when state is "error". */
  error?: string
  tabId?: number
}

/** One cue of the translation line, reported back by the content script for the SRT export. */
export interface TranslatedCue {
  start: number
  end: number
  text: string
}

// popup -> background
export type PopupMessage =
  | { to: 'background'; type: 'start'; tabId: number; settings: ExtensionSettings }
  | { to: 'background'; type: 'stop' }
  | { to: 'background'; type: 'get-status' }
  | { to: 'background'; type: 'get-captions' }
  | { to: 'background'; type: 'update-settings'; settings: ExtensionSettings }

// background -> offscreen
export type OffscreenMessage =
  | { to: 'offscreen'; type: 'capture-start'; streamId: string; settings: ExtensionSettings }
  | { to: 'offscreen'; type: 'capture-stop' }

// offscreen -> background
export type FromOffscreenMessage =
  | { to: 'background'; type: 'words'; words: Word[]; captureNowSec: number; language: string }
  | { to: 'background'; type: 'status'; status: CaptureStatus }

// background -> content script
export type ContentMessage =
  | { to: 'content'; type: 'show'; settings: ExtensionSettings; fonts: FontPayload[] }
  | { to: 'content'; type: 'words'; words: Word[]; captureNowSec: number; language: string }
  | { to: 'content'; type: 'status'; status: CaptureStatus }
  | { to: 'content'; type: 'settings'; settings: ExtensionSettings }
  | { to: 'content'; type: 'hide' }

// content script -> background
export type FromContentMessage = { to: 'background'; type: 'translated'; cues: TranslatedCue[] }

/** A bundled font handed to the content script (base64 woff2), loaded with the FontFace API. */
export interface FontPayload {
  family: string
  weight: string
  data: string
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isStr = (v: unknown, max = 10_000): v is string => typeof v === 'string' && v.length <= max

/** At most this many words per message (a 28 s batch has well under 200). */
const MAX_WORDS = 2000

export function sanitizeWords(v: unknown): Word[] | null {
  if (!Array.isArray(v) || v.length > MAX_WORDS) return null
  const out: Word[] = []
  for (const w of v) {
    if (!isObj(w) || !isStr(w.id, 64) || !isStr(w.text, 200) || !isNum(w.start) || !isNum(w.end)) return null
    if (w.start < 0 || w.end < w.start) return null
    out.push({ id: w.id, text: w.text, start: w.start, end: w.end })
  }
  return out
}

const STATES: readonly CaptureState[] = ['idle', 'starting', 'loading', 'listening', 'error']

export function sanitizeStatus(v: unknown): CaptureStatus | null {
  if (!isObj(v) || typeof v.state !== 'string' || !(STATES as readonly string[]).includes(v.state)) return null
  const s: CaptureStatus = { state: v.state as CaptureState }
  if (isNum(v.progress)) s.progress = Math.min(1, Math.max(0, v.progress))
  if (isStr(v.language, 8) && /^[a-z]{2,3}$/.test(v.language)) s.language = v.language
  if (v.device === 'webgpu' || v.device === 'wasm') s.device = v.device
  if (isStr(v.error, 64) && /^[a-zA-Z_]+$/.test(v.error)) s.error = v.error
  if (isNum(v.tabId)) s.tabId = v.tabId
  return s
}

function sanitizeCues(v: unknown): TranslatedCue[] | null {
  if (!Array.isArray(v) || v.length > 500) return null
  const out: TranslatedCue[] = []
  for (const c of v) {
    if (!isObj(c) || !isNum(c.start) || !isNum(c.end) || !isStr(c.text, 1000) || c.end < c.start) return null
    out.push({ start: c.start, end: c.end, text: c.text })
  }
  return out
}

function sanitizeFonts(v: unknown): FontPayload[] | null {
  if (!Array.isArray(v) || v.length > 8) return null
  const out: FontPayload[] = []
  for (const f of v) {
    if (!isObj(f) || !isStr(f.family, 64) || !isStr(f.weight, 16) || !isStr(f.data, 2_000_000)) return null
    if (!/^[\w -]+$/.test(f.family) || !/^\d+( \d+)?$/.test(f.weight) || !/^[A-Za-z0-9+/=]*$/.test(f.data)) return null
    out.push({ family: f.family, weight: f.weight, data: f.data })
  }
  return out
}

/** Messages the background accepts (from the popup, the offscreen document or the content script). */
export function parseBackgroundMessage(v: unknown): PopupMessage | FromOffscreenMessage | FromContentMessage | null {
  if (!isObj(v) || v.to !== 'background') return null
  switch (v.type) {
    case 'start':
      return isNum(v.tabId) ? { to: 'background', type: 'start', tabId: v.tabId, settings: sanitizeSettings(v.settings) } : null
    case 'update-settings':
      return { to: 'background', type: 'update-settings', settings: sanitizeSettings(v.settings) }
    case 'stop':
    case 'get-status':
    case 'get-captions':
      return { to: 'background', type: v.type }
    case 'words': {
      const words = sanitizeWords(v.words)
      if (!words || !isNum(v.captureNowSec) || !isStr(v.language, 8)) return null
      return { to: 'background', type: 'words', words, captureNowSec: v.captureNowSec, language: v.language }
    }
    case 'status': {
      const status = sanitizeStatus(v.status)
      return status ? { to: 'background', type: 'status', status } : null
    }
    case 'translated': {
      const cues = sanitizeCues(v.cues)
      return cues ? { to: 'background', type: 'translated', cues } : null
    }
    default:
      return null
  }
}

export function parseOffscreenMessage(v: unknown): OffscreenMessage | null {
  if (!isObj(v) || v.to !== 'offscreen') return null
  if (v.type === 'capture-start' && isStr(v.streamId, 512) && v.streamId.length > 0)
    return { to: 'offscreen', type: 'capture-start', streamId: v.streamId, settings: sanitizeSettings(v.settings) }
  if (v.type === 'capture-stop') return { to: 'offscreen', type: 'capture-stop' }
  return null
}

export function parseContentMessage(v: unknown): ContentMessage | null {
  if (!isObj(v) || v.to !== 'content') return null
  switch (v.type) {
    case 'show': {
      const fonts = sanitizeFonts(v.fonts ?? [])
      return fonts ? { to: 'content', type: 'show', settings: sanitizeSettings(v.settings), fonts } : null
    }
    case 'settings':
      return { to: 'content', type: 'settings', settings: sanitizeSettings(v.settings) }
    case 'words': {
      const words = sanitizeWords(v.words)
      if (!words || !isNum(v.captureNowSec) || !isStr(v.language, 8)) return null
      return { to: 'content', type: 'words', words, captureNowSec: v.captureNowSec, language: v.language }
    }
    case 'status': {
      const status = sanitizeStatus(v.status)
      return status ? { to: 'content', type: 'status', status } : null
    }
    case 'hide':
      return { to: 'content', type: 'hide' }
    default:
      return null
  }
}

/**
 * Whether a runtime message comes from this extension: its own pages (popup, offscreen) or a
 * content script it injected. Other extensions cannot reach onMessage without externally_connectable,
 * but checking the id keeps that true even if the manifest changes.
 */
export function isOwnSender(sender: { id?: string }, ownId: string): boolean {
  return sender.id === ownId
}

/** Whether the sender is one of this extension's own pages (not a content script in a web page). */
export function isExtensionPage(sender: { id?: string; url?: string; tab?: unknown }, ownId: string): boolean {
  return sender.id === ownId && typeof sender.url === 'string' && sender.url.startsWith(`chrome-extension://${ownId}/`)
}
