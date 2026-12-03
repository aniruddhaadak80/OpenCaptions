import { useSyncExternalStore } from 'react'

export type Theme = 'dark' | 'light'
const listeners = new Set<() => void>()

function current(): Theme {
  return typeof document !== 'undefined' && !document.documentElement.classList.contains('dark') ? 'light' : 'dark'
}

export function setTheme(t: Theme): void {
  document.documentElement.classList.toggle('dark', t === 'dark')
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t === 'dark' ? '#0b0b12' : '#fafaf7')
  try {
    localStorage.setItem('oc:theme', t)
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l())
}

export function toggleTheme(): void {
  setTheme(current() === 'dark' ? 'light' : 'dark')
}

export function useTheme(): Theme {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    current,
    () => 'dark' as Theme,
  )
}
