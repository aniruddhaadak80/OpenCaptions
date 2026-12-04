import { useSyncExternalStore } from 'react'

/**
 * Themes are sets of design tokens (see src/styles/index.css). Each one is drawn on a light or
 * dark base, which drives Tailwind's `dark:` variant through the `.dark` class; moods add their
 * own token overrides through `data-theme` on <html>.
 *
 * The inline boot script in index.html applies the saved theme before first paint; keep its
 * THEMES list and DARK set in sync with this file (src/app/theme.test.ts checks both).
 */
export const THEMES = ['dark', 'light', 'midnight', 'sunset', 'ocean', 'contrast'] as const
export type Theme = (typeof THEMES)[number]
/** What the user picked: a fixed theme or "follow the OS". */
export type ThemePref = Theme | 'system'
export const THEME_PREFS: ThemePref[] = ['system', ...THEMES]

/** Themes drawn on a dark base. */
export const DARK_THEMES: ReadonlySet<Theme> = new Set<Theme>(['dark', 'midnight', 'ocean', 'contrast'])

/** Browser chrome colour (meta theme-color) per theme: the page background. */
export const THEME_COLOR: Record<Theme, string> = {
  dark: '#0b0b12',
  light: '#fafaf7',
  midnight: '#000000',
  sunset: '#fff6ec',
  ocean: '#061420',
  contrast: '#000000',
}

/** Three swatches per theme for pickers: background, surface, accent. */
export const THEME_SWATCH: Record<Theme, [string, string, string]> = {
  dark: ['#0b0b12', '#1b1b27', '#facc15'],
  light: ['#fafaf7', '#e9e8e2', '#14141c'],
  midnight: ['#000000', '#16161c', '#facc15'],
  sunset: ['#fff6ec', '#fde3cb', '#c2410c'],
  ocean: ['#061420', '#12283d', '#38bdf8'],
  contrast: ['#000000', '#ffffff', '#ffe500'],
}

const KEY = 'oc:theme'
const listeners = new Set<() => void>()
const media = typeof matchMedia !== 'undefined' ? matchMedia('(prefers-color-scheme: dark)') : null

export function isThemePref(v: unknown): v is ThemePref {
  return typeof v === 'string' && (THEME_PREFS as string[]).includes(v)
}

function readPref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY)
    if (isThemePref(v)) return v
  } catch {
    /* ignore */
  }
  return 'system'
}

let pref: ThemePref = typeof window === 'undefined' ? 'system' : readPref()

/** The theme a preference draws: "system" follows the OS between dark and light. */
export function resolveTheme(p: ThemePref, osDark = media ? media.matches : true): Theme {
  return p === 'system' ? (osDark ? 'dark' : 'light') : p
}

function current(): Theme {
  if (typeof document === 'undefined') return 'dark'
  const v = document.documentElement.dataset.theme
  return (THEMES as readonly string[]).includes(v ?? '') ? (v as Theme) : document.documentElement.classList.contains('dark') ? 'dark' : 'light'
}

function apply(t: Theme, animate: boolean): void {
  const root = document.documentElement
  if (root.dataset.theme === t && root.classList.contains('dark') === DARK_THEMES.has(t)) return
  const reduce = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
  if (animate && !reduce) {
    root.classList.add('oc-theme-switching')
    window.setTimeout(() => root.classList.remove('oc-theme-switching'), 300)
  }
  root.classList.toggle('dark', DARK_THEMES.has(t))
  root.dataset.theme = t
  // index.html has one theme-color per colour scheme; once the app knows the theme, both follow it.
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) meta.setAttribute('content', THEME_COLOR[t])
}

// Follow the OS while the preference is "system".
media?.addEventListener?.('change', () => {
  if (pref !== 'system') return
  apply(resolveTheme('system'), true)
  listeners.forEach((l) => l())
})

// The boot script sets the class before first paint; make sure data-theme matches it too.
if (typeof document !== 'undefined') apply(resolveTheme(pref), false)

export function setThemePref(p: ThemePref): void {
  pref = p
  try {
    localStorage.setItem(KEY, p)
  } catch {
    /* ignore */
  }
  apply(resolveTheme(p), true)
  listeners.forEach((l) => l())
}

/** Kept for callers that set a concrete theme. */
export function setTheme(t: Theme): void {
  setThemePref(t)
}

export function getThemePref(): ThemePref {
  return pref
}

const ORDER: ThemePref[] = ['dark', 'light', 'system']
/** Cycle dark → light → system (the moods are picked from the theme menu or Ctrl+K). */
export function cycleTheme(): ThemePref {
  const i = ORDER.indexOf(pref)
  const next = ORDER[(i + 1) % ORDER.length]
  setThemePref(next)
  return next
}

/** Flip between a dark and a light base (leaves "system" and moods). */
export function toggleTheme(): void {
  setThemePref(DARK_THEMES.has(current()) ? 'light' : 'dark')
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, current, () => 'dark' as Theme)
}

/** True when the drawn theme has a dark base. */
export function useIsDark(): boolean {
  return DARK_THEMES.has(useTheme())
}

export function useThemePref(): ThemePref {
  return useSyncExternalStore(subscribe, () => pref, () => 'system' as ThemePref)
}
