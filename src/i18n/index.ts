import { useSyncExternalStore } from 'react'
import { en, type MessageKey, type Messages } from './en'
import { formatMessage } from './format'

/**
 * UI locales. `label` is the language's own name (the picker shows it to people who may not read
 * the current UI language), `tag` is the BCP 47 tag used for <html lang>, Intl and hreflang, and
 * `dir` drives <html dir>. English ships in the main bundle; every other dictionary (Bengali and
 * Hindi included, ~100 KB each) is a separate chunk loaded the first time it is needed.
 */
export const LOCALES = [
  { id: 'en', label: 'English', english: 'English', tag: 'en', dir: 'ltr' },
  { id: 'bn', label: 'বাংলা', english: 'Bengali', tag: 'bn', dir: 'ltr' },
  { id: 'hi', label: 'हिन्दी', english: 'Hindi', tag: 'hi', dir: 'ltr' },
  { id: 'es', label: 'Español', english: 'Spanish', tag: 'es', dir: 'ltr' },
  { id: 'pt-BR', label: 'Português (Brasil)', english: 'Portuguese (Brazil)', tag: 'pt-BR', dir: 'ltr' },
  { id: 'fr', label: 'Français', english: 'French', tag: 'fr', dir: 'ltr' },
  { id: 'de', label: 'Deutsch', english: 'German', tag: 'de', dir: 'ltr' },
  { id: 'id', label: 'Bahasa Indonesia', english: 'Indonesian', tag: 'id', dir: 'ltr' },
  { id: 'ar', label: 'العربية', english: 'Arabic', tag: 'ar', dir: 'rtl' },
  { id: 'ur', label: 'اردو', english: 'Urdu', tag: 'ur', dir: 'rtl' },
  { id: 'ta', label: 'தமிழ்', english: 'Tamil', tag: 'ta', dir: 'ltr' },
  { id: 'te', label: 'తెలుగు', english: 'Telugu', tag: 'te', dir: 'ltr' },
  { id: 'mr', label: 'मराठी', english: 'Marathi', tag: 'mr', dir: 'ltr' },
  { id: 'gu', label: 'ગુજરાતી', english: 'Gujarati', tag: 'gu', dir: 'ltr' },
  { id: 'ja', label: '日本語', english: 'Japanese', tag: 'ja', dir: 'ltr' },
] as const

export type Locale = (typeof LOCALES)[number]['id']
export type LocaleInfo = (typeof LOCALES)[number]

const LOCALE_IDS = new Set<string>(LOCALES.map((l) => l.id))
export const isLocale = (s: unknown): s is Locale => typeof s === 'string' && LOCALE_IDS.has(s)
export const localeInfo = (l: Locale): LocaleInfo => LOCALES.find((x) => x.id === l) ?? LOCALES[0]

type Lazy = Exclude<Locale, 'en'>
/** Chunk loaders for the dictionaries that are not in the main bundle. */
export const loaders: Record<Lazy, () => Promise<Partial<Messages>>> = {
  bn: () => import('./bn').then((m) => m.bn),
  hi: () => import('./hi').then((m) => m.hi),
  es: () => import('./es').then((m) => m.es),
  'pt-BR': () => import('./pt-BR').then((m) => m.ptBR),
  fr: () => import('./fr').then((m) => m.fr),
  de: () => import('./de').then((m) => m.de),
  id: () => import('./id').then((m) => m.id),
  ar: () => import('./ar').then((m) => m.ar),
  ur: () => import('./ur').then((m) => m.ur),
  ta: () => import('./ta').then((m) => m.ta),
  te: () => import('./te').then((m) => m.te),
  mr: () => import('./mr').then((m) => m.mr),
  gu: () => import('./gu').then((m) => m.gu),
  ja: () => import('./ja').then((m) => m.ja),
}

/** Loaded dictionaries. Lazy locales appear here once `loadLocale` resolves. */
export const dictionaries: Partial<Record<Locale, Partial<Messages>>> = { en }

/** Load a locale's dictionary (no-op when it is already loaded). */
export async function loadLocale(l: Locale): Promise<Partial<Messages>> {
  const have = dictionaries[l]
  if (have) return have
  const dict = await loaders[l as Lazy]()
  dictionaries[l] = dict
  return dict
}

/**
 * Pick a UI locale from the browser's language list: exact tag first ("pt-BR"), then the
 * language part ("pt-PT" -> pt-BR, "es-419" -> es). Returns null when nothing matches.
 */
export function matchLocale(langs: readonly (string | null | undefined)[]): Locale | null {
  for (const raw of langs) {
    if (!raw) continue
    const lang = raw.trim()
    const exact = LOCALES.find((l) => l.tag.toLowerCase() === lang.toLowerCase())
    if (exact) return exact.id
    const base = lang.split(/[-_]/)[0].toLowerCase()
    const byBase = LOCALES.find((l) => l.tag.split('-')[0] === base)
    if (byBase) return byBase.id
  }
  return null
}

const STORAGE_KEY = 'oc:locale'

/** The saved choice, otherwise the first browser language we support, otherwise English. */
export function detectLocale(): Locale {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (isLocale(saved)) return saved
  } catch {
    /* storage blocked */
  }
  try {
    const nav = typeof navigator === 'undefined' ? [] : navigator.languages?.length ? navigator.languages : [navigator.language]
    return matchLocale(nav) ?? 'en'
  } catch {
    return 'en'
  }
}

let locale: Locale = 'en'
const listeners = new Set<() => void>()

/** Mirror the locale onto <html lang dir> (screen readers, font shaping, logical CSS). */
function applyDocument(l: Locale): void {
  if (typeof document === 'undefined') return
  const info = localeInfo(l)
  const root = document.documentElement
  root.lang = info.tag
  root.dir = info.dir
  void import('./fonts').then((m) => m.ensureUiFont(l)).catch(() => undefined)
}

function commit(l: Locale): void {
  locale = l
  applyDocument(l)
  listeners.forEach((f) => f())
}

/**
 * Switch the UI language and remember the choice. English (and any language already loaded)
 * switches synchronously; other locales switch as soon as their chunk has loaded.
 */
export function setLocale(l: Locale, opts: { persist?: boolean } = {}): Promise<void> {
  if (!isLocale(l)) return Promise.resolve()
  if (opts.persist !== false) {
    try {
      localStorage.setItem(STORAGE_KEY, l)
    } catch {
      /* ignore */
    }
  }
  if (dictionaries[l]) {
    commit(l)
    return Promise.resolve()
  }
  return loadLocale(l).then(
    () => commit(l),
    () => undefined, // offline and never cached: stay on the current language
  )
}

/**
 * Use `l` for this page view without saving it as the user's choice (a page that exists in one
 * language, or a build-time render). Safe without a DOM.
 */
export function initLocale(l: Locale): void {
  if (locale === l || !isLocale(l)) return
  if (dictionaries[l]) commit(l)
  else void loadLocale(l).then(() => commit(l), () => undefined)
}

export function getLocale(): Locale {
  return locale
}

/** BCP 47 tag of the current locale, for Intl and <html lang>. */
export function getLocaleTag(): string {
  return localeInfo(locale).tag
}

export function getDir(): 'ltr' | 'rtl' {
  return localeInfo(locale).dir
}

export function t(key: MessageKey, vars?: Record<string, string | number>): string {
  const msg: string = dictionaries[locale]?.[key] || en[key]
  return formatMessage(msg, vars, getLocaleTag())
}

/**
 * A caption style's one-line description in the current UI language. Built-in styles have a
 * `style.tagline.<id>` key; custom or imported styles keep their own text.
 */
export function styleTagline(s: { id: string; tagline: string }): string {
  const key = `style.tagline.${s.id}`
  return Object.prototype.hasOwnProperty.call(en, key) ? t(key as MessageKey) : s.tagline
}

/** Number in the current locale (digits, separators). */
export function formatNumber(n: number, opts?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(getLocaleTag(), opts).format(n)
}

/** Short date in the current locale. */
export function formatDate(d: Date | number, opts: Intl.DateTimeFormatOptions = { dateStyle: 'medium' }): string {
  return new Intl.DateTimeFormat(getLocaleTag(), opts).format(d)
}

/** A language's name in the current UI language ("de" -> "Alemán" in Spanish), or the fallback. */
export function languageName(code: string, fallback = code): string {
  try {
    const name = new Intl.DisplayNames([getLocaleTag()], { type: 'language', fallback: 'none' }).of(code)
    return name ? name.charAt(0).toLocaleUpperCase(getLocaleTag()) + name.slice(1) : fallback
  } catch {
    return fallback
  }
}

// Whisper uses a few non-ISO codes; map them for Intl.DisplayNames.
const DISPLAY_CODE: Record<string, string> = { jw: 'jv' }

/** Language list with names in the current UI language, sorted the way that language sorts. */
export function localizedLanguages<T extends { code: string; name: string }>(list: readonly T[]): T[] {
  const collator = new Intl.Collator(getLocaleTag())
  return list
    .map((l) => ({ ...l, name: languageName(DISPLAY_CODE[l.code] ?? l.code, l.name) }))
    .sort((a, b) => collator.compare(a.name, b.name))
}

/** Re-render on locale change and return the translator. */
export function useT(): typeof t {
  useLocale()
  return t
}

/** Current locale, re-rendering when it changes. */
export function useLocale(): Locale {
  return useSyncExternalStore(
    (f) => {
      listeners.add(f)
      return () => listeners.delete(f)
    },
    () => locale,
    () => locale,
  )
}

// First paint: detect, then (for a lazily loaded language) wait for its chunk before the app
// renders, so people never see an English flash. A failed load keeps English.
if (typeof window !== 'undefined') {
  const initial = detectLocale()
  if (!dictionaries[initial]) {
    try {
      await loadLocale(initial)
    } catch {
      /* offline before the chunk was cached */
    }
  }
  locale = dictionaries[initial] ? initial : 'en'
  applyDocument(locale)
}

export type { MessageKey, Messages }
