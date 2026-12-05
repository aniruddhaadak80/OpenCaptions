/**
 * Service worker: owns the capture session. The popup asks it to start on the active tab; it gets
 * a tab-capture stream id, injects the overlay into that tab (activeTab grant, no host
 * permissions), and hands the stream to the offscreen document, which runs Whisper. Words flow
 * offscreen -> here -> the tab's overlay, and are kept in session storage for the SRT export.
 * State lives in chrome.storage.session because the worker can be stopped between events.
 */
import { appendWords } from './shared/live'
import { mergeCues } from './shared/export'
import { fontsFor } from './shared/fonts'
import {
  isExtensionPage,
  parseBackgroundMessage,
  type CaptureStatus,
  type ContentMessage,
  type FontPayload,
  type OffscreenMessage,
  type TranslatedCue,
} from './shared/messages'
import { sanitizeSettings, type ExtensionSettings } from './shared/settings'
import { getPreset } from '../../../src/captions/presets'
import type { Word } from '../../../src/engine/types'

const OFFSCREEN_URL = 'offscreen/offscreen.html'

interface Session {
  tabId: number | null
  title?: string
  status: CaptureStatus
  words: Word[]
  language: string
  cues: TranslatedCue[]
  settings: ExtensionSettings
}

const EMPTY: Session = { tabId: null, status: { state: 'idle' }, words: [], language: '', cues: [], settings: sanitizeSettings({}) }

let cache: Session | null = null
let chain: Promise<unknown> = Promise.resolve()

async function load(): Promise<Session> {
  if (cache) return cache
  const got = (await chrome.storage.session.get('oc:session'))['oc:session'] as Partial<Session> | undefined
  cache = { ...EMPTY, ...(got ?? {}) }
  return cache
}

/** Serialise read-modify-write updates so concurrent messages never lose words. */
function update(fn: (s: Session) => Session | void): Promise<Session> {
  const run = chain.then(async () => {
    const s = await load()
    cache = fn(s) ?? s
    await chrome.storage.session.set({ 'oc:session': cache })
    return cache
  })
  chain = run.catch(() => undefined)
  return run
}

async function sendToTab(tabId: number | null, msg: ContentMessage): Promise<boolean> {
  if (tabId === null) return false
  try {
    await chrome.tabs.sendMessage(tabId, msg, { frameId: 0 })
    return true
  } catch {
    return false // tab closed or navigated away; the overlay is gone
  }
}

async function sendToOffscreen(msg: OffscreenMessage): Promise<void> {
  await chrome.runtime.sendMessage(msg).catch(() => undefined)
}

async function ensureOffscreen(): Promise<void> {
  const url = chrome.runtime.getURL(OFFSCREEN_URL)
  const existing = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] })
  if (existing.length) return
  await chrome.offscreen.createDocument({
    url: OFFSCREEN_URL,
    reasons: ['USER_MEDIA'],
    justification: 'Transcribe the captured tab audio on-device with Whisper and keep it audible.',
  })
}

async function closeOffscreen(): Promise<void> {
  const url = chrome.runtime.getURL(OFFSCREEN_URL)
  const existing = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] })
  if (existing.length) await chrome.offscreen.closeDocument().catch(() => undefined)
}

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf)
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

async function fontPayloads(settings: ExtensionSettings): Promise<FontPayload[]> {
  const style = getPreset(settings.styleId)
  const out: FontPayload[] = []
  for (const f of fontsFor(style.font.family, style.font.weight)) {
    try {
      const res = await fetch(chrome.runtime.getURL(f.file))
      if (!res.ok) continue
      // One file per family is sent, so let it answer every weight the renderer asks for.
      out.push({ family: f.family, weight: '100 900', data: toBase64(await res.arrayBuffer()) })
    } catch {
      // A missing font only means the renderer falls back to the system stack.
    }
  }
  return out
}

async function inject(tabId: number, settings: ExtensionSettings): Promise<boolean> {
  try {
    await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: ['content.js'] })
  } catch {
    return false // chrome:// pages, the Web Store, or the activeTab grant is gone
  }
  return sendToTab(tabId, { to: 'content', type: 'show', settings, fonts: await fontPayloads(settings) })
}

async function setStatus(status: CaptureStatus): Promise<void> {
  const s = await update((s) => {
    s.status = { ...status, tabId: s.tabId ?? undefined }
  })
  await sendToTab(s.tabId, { to: 'content', type: 'status', status: s.status })
  const tabId = s.tabId ?? undefined
  const on = status.state === 'listening' || status.state === 'loading' || status.state === 'starting'
  await chrome.action.setBadgeText({ text: on ? 'CC' : '', tabId }).catch(() => undefined)
  if (on) await chrome.action.setBadgeBackgroundColor({ color: '#7c3aed', tabId }).catch(() => undefined)
}

async function start(tabId: number, settings: ExtensionSettings): Promise<CaptureStatus> {
  const prev = await load()
  if (prev.tabId !== null && prev.status.state !== 'idle' && prev.status.state !== 'error') await stop()
  const tab = (await chrome.tabs.query({ active: true, currentWindow: true })).find((t) => t.id === tabId)
  await update(() => ({ ...EMPTY, tabId, title: tab?.title, settings, status: { state: 'starting', tabId } }))
  await chrome.storage.local.set({ 'oc:settings': settings })

  let streamId: string
  try {
    streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId })
  } catch {
    await setStatus({ state: 'error', error: 'errCapture' })
    return (await load()).status
  }
  if (!(await inject(tabId, settings))) {
    await setStatus({ state: 'error', error: 'errInject' })
    return (await load()).status
  }
  await ensureOffscreen()
  await setStatus({ state: 'loading', progress: 0 })
  await sendToOffscreen({ to: 'offscreen', type: 'capture-start', streamId, settings })
  return (await load()).status
}

async function stop(): Promise<CaptureStatus> {
  const s = await load()
  await sendToOffscreen({ to: 'offscreen', type: 'capture-stop' })
  await sendToTab(s.tabId, { to: 'content', type: 'hide' })
  // Closing the document frees the model (hundreds of MB) and ends the capture for sure.
  await closeOffscreen()
  await setStatus({ state: 'idle' })
  return (await load()).status
}

chrome.runtime.onMessage.addListener((raw, sender, sendResponse) => {
  const msg = parseBackgroundMessage(raw)
  if (!msg) return false
  const fromPage = isExtensionPage(sender, chrome.runtime.id)

  const handle = async (): Promise<unknown> => {
    switch (msg.type) {
      case 'translated': {
        // Only the overlay in the captured tab reports translations.
        const s = await load()
        if (sender.id !== chrome.runtime.id || sender.tab?.id === undefined || sender.tab.id !== s.tabId) return null
        await update((x) => {
          x.cues = mergeCues(x.cues, msg.cues)
        })
        return null
      }
      default:
        break
    }
    if (!fromPage) return null // everything else comes from the popup or the offscreen document
    switch (msg.type) {
      case 'start':
        return start(msg.tabId, msg.settings)
      case 'stop':
        return stop()
      case 'get-status': {
        const s = await load()
        return { status: s.status, settings: s.settings, words: s.words.length, cues: s.cues.length }
      }
      case 'get-captions': {
        const s = await load()
        return { words: s.words, language: s.language, cues: s.cues, title: s.title }
      }
      case 'update-settings': {
        const s = await update((x) => {
          x.settings = msg.settings
        })
        await chrome.storage.local.set({ 'oc:settings': msg.settings })
        if (s.status.state !== 'idle') {
          await sendToTab(s.tabId, { to: 'content', type: 'show', settings: msg.settings, fonts: await fontPayloads(msg.settings) })
        }
        return null
      }
      case 'words': {
        const s = await update((x) => {
          x.words = appendWords(x.words, msg.words, 20_000)
          x.language = msg.language
        })
        await sendToTab(s.tabId, { to: 'content', type: 'words', words: msg.words, captureNowSec: msg.captureNowSec, language: msg.language })
        return null
      }
      case 'status':
        await setStatus(msg.status)
        return null
    }
  }
  handle().then(sendResponse, () => sendResponse(null))
  return true
})

chrome.tabs.onRemoved.addListener((tabId) => {
  void load().then((s) => {
    if (s.tabId === tabId && s.status.state !== 'idle') void stop()
  })
})

chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status !== 'complete') return
  void load().then(async (s) => {
    if (s.tabId !== tabId || s.status.state === 'idle' || s.status.state === 'error') return
    // A navigation wiped the overlay. Re-inject while the activeTab grant lasts (same origin);
    // otherwise stop instead of transcribing a page the user cannot see captions on.
    if (!(await inject(tabId, s.settings))) await stop()
  })
})
