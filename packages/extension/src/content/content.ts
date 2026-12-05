/**
 * Content script, injected only into the tab the user started captions on (activeTab +
 * scripting, no host permissions). It draws the overlay and, when asked, translates caption
 * pages with Chrome's on-device Translator API. It never reads, records or downloads the page's media.
 */
import { CaptionOverlay } from './overlay'
import { parseContentMessage, type FontPayload, type FromContentMessage, type TranslatedCue } from '../shared/messages'
import type { ExtensionSettings } from '../shared/settings'

interface TranslatorLike {
  translate(text: string): Promise<string>
}
interface TranslatorStatic {
  availability(o: { sourceLanguage: string; targetLanguage: string }): Promise<string>
  create(o: { sourceLanguage: string; targetLanguage: string }): Promise<TranslatorLike>
}

const FLAG = '__openCaptionsOverlay'
const g = globalThis as unknown as Record<string, unknown>

/** Translator for a pair, or null when the browser has no on-device model for it. */
export async function makeTranslator(source: string, target: string): Promise<((text: string) => Promise<string>) | null> {
  const T = (globalThis as unknown as { Translator?: TranslatorStatic }).Translator
  if (!T || !target || source === target) return null
  try {
    const avail = await T.availability({ sourceLanguage: source, targetLanguage: target })
    if (avail === 'unavailable') return null
    const tr = await T.create({ sourceLanguage: source, targetLanguage: target })
    return (text) => tr.translate(text)
  } catch {
    return null // e.g. the pair still needs a download that requires a click in the popup first
  }
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

const loadedFonts = new Set<string>()

/** Register bundled fonts from bytes: no fetch, so the page's font-src CSP does not apply. */
async function loadFonts(fonts: FontPayload[]): Promise<void> {
  for (const f of fonts) {
    const key = `${f.family}|${f.weight}`
    if (loadedFonts.has(key)) continue
    try {
      const face = new FontFace(f.family, base64ToBytes(f.data), { weight: f.weight })
      await face.load()
      document.fonts.add(face)
      loadedFonts.add(key)
    } catch {
      // Fall back to the system font stack.
    }
  }
}

function main(): void {
  if (g[FLAG]) return // already injected into this page (start pressed again)
  g[FLAG] = true

  let overlay: CaptionOverlay | null = null
  let settings: ExtensionSettings | null = null
  let translatorFor = ''
  const pending: TranslatedCue[] = []
  let flushTimer: ReturnType<typeof setTimeout> | null = null

  const report = (cues: TranslatedCue[]) => {
    pending.push(...cues)
    if (flushTimer) return
    flushTimer = setTimeout(() => {
      flushTimer = null
      const msg: FromContentMessage = { to: 'background', type: 'translated', cues: pending.splice(0, 500) }
      void chrome.runtime.sendMessage(msg).catch(() => undefined)
      if (pending.length) report([])
    }, 1000)
  }

  const ensureTranslator = async (language: string) => {
    if (!overlay || !settings) return
    const pair = settings.translateTo ? `${language}>${settings.translateTo}` : ''
    if (pair === translatorFor) return
    translatorFor = pair
    overlay.setTranslator(pair ? await makeTranslator(language, settings.translateTo) : null)
  }

  chrome.runtime.onMessage.addListener((raw, sender) => {
    if (sender.id !== chrome.runtime.id) return false
    const msg = parseContentMessage(raw)
    if (!msg) return false
    switch (msg.type) {
      case 'show':
        settings = msg.settings
        void loadFonts(msg.fonts)
        if (!overlay) {
          overlay = new CaptionOverlay(document, msg.settings, {
            onTranslated: report,
            message: (k, subs) => chrome.i18n.getMessage(k, subs) || k,
          })
          overlay.mount()
        } else overlay.setSettings(msg.settings)
        translatorFor = '-' // re-evaluate the translation pair on the next words
        break
      case 'settings':
        settings = msg.settings
        overlay?.setSettings(msg.settings)
        translatorFor = '-'
        break
      case 'words':
        overlay?.addWords(msg.words, msg.captureNowSec, msg.language)
        void ensureTranslator(msg.language)
        break
      case 'status':
        overlay?.setStatus(msg.status)
        break
      case 'hide':
        overlay?.unmount()
        overlay = null
        translatorFor = ''
        break
    }
    return false
  })
}

main()
