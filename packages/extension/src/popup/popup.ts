/**
 * Toolbar popup: pick language, model, style and translation, start/stop captions on the active
 * tab, and download what was captured as SRT. All text is set with textContent.
 */
import { PRESETS } from '../../../../src/captions/presets'
import { supportedLanguages } from '../../../../src/engine/languages'
import type { Word } from '../../../../src/engine/types'
import { capturedToSrt, cuesToSrt, exportFileName } from '../shared/export'
import type { CaptureStatus, TranslatedCue } from '../shared/messages'
import { DEFAULT_SETTINGS, POSITION_CHOICES, SIZE_CHOICES, TRANSLATE_TARGETS, sanitizeSettings, type ExtensionSettings } from '../shared/settings'

const t = (key: string, subs?: string[]) => chrome.i18n.getMessage(key, subs) || key
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

const ui = {
  status: $<HTMLParagraphElement>('status'),
  toggle: $<HTMLButtonElement>('toggle'),
  form: $<HTMLFormElement>('settings'),
  language: $<HTMLSelectElement>('language'),
  model: $<HTMLSelectElement>('model'),
  styleId: $<HTMLSelectElement>('styleId'),
  size: $<HTMLSelectElement>('size'),
  position: $<HTMLSelectElement>('position'),
  translateTo: $<HTMLSelectElement>('translateTo'),
  count: $<HTMLParagraphElement>('words-count'),
  exportBtn: $<HTMLButtonElement>('export'),
  exportTr: $<HTMLButtonElement>('export-translated'),
}

const uiLang = (chrome.i18n.getUILanguage?.() || navigator.language || 'en').split('-')[0]
document.documentElement.lang = ['bn', 'hi'].includes(uiLang) ? uiLang : 'en'

function option(select: HTMLSelectElement, value: string, label: string): void {
  const o = document.createElement('option')
  o.value = value
  o.textContent = label
  select.append(o)
}

function languageName(code: string): string {
  try {
    const native = new Intl.DisplayNames([code], { type: 'language' }).of(code)
    const local = new Intl.DisplayNames([uiLang], { type: 'language' }).of(code)
    return native && local && native !== local ? `${local} (${native})` : (local ?? native ?? code)
  } catch {
    return code
  }
}

function fillOptions(): void {
  for (const el of document.querySelectorAll<HTMLElement>('[data-i18n]')) el.textContent = t(el.dataset.i18n ?? '')
  option(ui.language, 'auto', t('autoDetect'))
  // Bengali, Hindi and English first: the languages this project is built around.
  const first = ['bn', 'hi', 'en']
  for (const code of first) option(ui.language, code, languageName(code))
  for (const l of supportedLanguages) if (!first.includes(l.code)) option(ui.language, l.code, languageName(l.code))
  option(ui.model, 'tiny', t('modelTiny'))
  option(ui.model, 'base', t('modelBase'))
  for (const p of PRESETS) option(ui.styleId, p.id, p.name)
  const sizes = ['sizeSmall', 'sizeMedium', 'sizeLarge']
  SIZE_CHOICES.forEach((v, i) => option(ui.size, String(v), t(sizes[i])))
  const positions = ['positionTop', 'positionMiddle', 'positionBottom']
  POSITION_CHOICES.forEach((v, i) => option(ui.position, String(v), t(positions[i])))
  option(ui.translateTo, '', t('translateOff'))
  for (const code of TRANSLATE_TARGETS) option(ui.translateTo, code, languageName(code))
}

function readForm(): ExtensionSettings {
  return sanitizeSettings({
    language: ui.language.value,
    model: ui.model.value,
    styleId: ui.styleId.value,
    size: Number(ui.size.value),
    position: Number(ui.position.value),
    translateTo: ui.translateTo.value,
  })
}

function writeForm(s: ExtensionSettings): void {
  ui.language.value = s.language
  ui.model.value = s.model
  ui.styleId.value = s.styleId
  ui.size.value = String(s.size)
  ui.position.value = String(s.position)
  ui.translateTo.value = s.translateTo
}

let state: CaptureStatus['state'] = 'idle'
let translateNote = ''

function render(status: CaptureStatus, words: number, cues: number): void {
  state = status.state
  const running = state === 'starting' || state === 'loading' || state === 'listening'
  ui.toggle.textContent = t(running ? 'stop' : 'start')
  ui.toggle.setAttribute('aria-pressed', String(running))
  // The model and language are fixed for a running capture; style, size, position apply live.
  ui.model.disabled = running
  ui.language.disabled = running
  let text = t('statusIdle')
  if (state === 'starting') text = t('statusStarting')
  else if (state === 'loading') text = t('statusLoading', [String(Math.round((status.progress ?? 0) * 100))])
  else if (state === 'listening') text = t('statusListening', [status.language ? languageName(status.language) : t('autoDetect'), status.device === 'webgpu' ? 'WebGPU' : 'WASM'])
  else if (state === 'error') text = t(status.error ?? 'errGeneric')
  ui.status.textContent = translateNote ? `${text} ${translateNote}` : text
  ui.status.dataset.state = state
  ui.count.textContent = t('wordsCaptured', [String(words)])
  ui.exportBtn.disabled = words === 0
  ui.exportTr.hidden = cues === 0
}

interface StatusReply {
  status: CaptureStatus
  settings: ExtensionSettings
  words: number
  cues: number
}

async function refresh(): Promise<StatusReply | null> {
  const r = await chrome.runtime.sendMessage<StatusReply | null>({ to: 'background', type: 'get-status' }).catch(() => null)
  if (r) render(r.status, r.words, r.cues)
  return r
}

interface TranslatorStatic {
  availability(o: { sourceLanguage: string; targetLanguage: string }): Promise<string>
  create(o: {
    sourceLanguage: string
    targetLanguage: string
    monitor?: (m: EventTarget) => void
  }): Promise<unknown>
}

/**
 * Downloading a translation model needs a click, which the popup has and the overlay does not:
 * start the download here so the overlay can create the translator later without one.
 */
async function prepareTranslator(s: ExtensionSettings): Promise<void> {
  translateNote = ''
  const T = (globalThis as unknown as { Translator?: TranslatorStatic }).Translator
  if (!s.translateTo) return
  if (!T) {
    translateNote = t('translateUnavailable')
    return
  }
  if (s.language === 'auto' || s.language === s.translateTo) return
  try {
    const pair = { sourceLanguage: s.language, targetLanguage: s.translateTo }
    const avail = await T.availability(pair)
    if (avail === 'unavailable') {
      translateNote = t('translateUnavailable')
      return
    }
    if (avail === 'downloadable' || avail === 'downloading') {
      void T.create({
        ...pair,
        monitor: (m) =>
          m.addEventListener('downloadprogress', (e) => {
            translateNote = t('translateDownloading', [String(Math.round(((e as ProgressEvent).loaded ?? 0) * 100))])
          }),
      }).catch(() => undefined)
    }
  } catch {
    // Translation is optional; captions still run.
  }
}

function download(text: string, name: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/x-subrip;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

async function exportSrt(translated: boolean): Promise<void> {
  const r = await chrome.runtime
    .sendMessage<{ words: Word[]; language: string; cues: TranslatedCue[]; title?: string } | null>({ to: 'background', type: 'get-captions' })
    .catch(() => null)
  if (!r) return
  if (translated) download(cuesToSrt(r.cues), exportFileName(r.title, `.${readForm().translateTo || 'translated'}`))
  else download(capturedToSrt(r.words, r.language || 'en'), exportFileName(r.title, r.language ? `.${r.language}` : ''))
}

async function main(): Promise<void> {
  fillOptions()
  const stored = (await chrome.storage.local.get('oc:settings'))['oc:settings']
  writeForm(stored ? sanitizeSettings(stored) : DEFAULT_SETTINGS)
  const r = await refresh()
  if (r && r.status.state !== 'idle') writeForm(r.settings)

  ui.toggle.addEventListener('click', async () => {
    const running = state === 'starting' || state === 'loading' || state === 'listening'
    if (running) {
      await chrome.runtime.sendMessage({ to: 'background', type: 'stop' }).catch(() => undefined)
    } else {
      const settings = readForm()
      void prepareTranslator(settings)
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
      if (tab?.id === undefined || !/^(https?|file):/.test(tab.url ?? 'https:')) {
        ui.status.textContent = t('statusUnsupportedPage')
        ui.status.dataset.state = 'error'
        return
      }
      render({ state: 'starting' }, 0, 0)
      await chrome.runtime.sendMessage({ to: 'background', type: 'start', tabId: tab.id, settings }).catch(() => undefined)
    }
    await refresh()
  })

  ui.form.addEventListener('change', () => {
    const settings = readForm()
    void chrome.storage.local.set({ 'oc:settings': settings })
    void chrome.runtime.sendMessage({ to: 'background', type: 'update-settings', settings }).catch(() => undefined)
    if (ui.translateTo.value) void prepareTranslator(settings)
  })
  ui.form.addEventListener('submit', (e) => e.preventDefault())
  ui.exportBtn.addEventListener('click', () => void exportSrt(false))
  ui.exportTr.addEventListener('click', () => void exportSrt(true))

  setInterval(() => void refresh(), 700)
}

void main()
