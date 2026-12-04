import { useCallback, type PointerEvent as RPointerEvent } from 'react'

/** Pointer-following highlight for cards (.oc-spotlight). Sets --mx/--my; no re-render. */
export function useSpotlight() {
  return useCallback((e: RPointerEvent<HTMLElement>) => {
    const el = e.currentTarget
    const r = el.getBoundingClientRect()
    el.style.setProperty('--mx', `${e.clientX - r.left}px`)
    el.style.setProperty('--my', `${e.clientY - r.top}px`)
  }, [])
}
