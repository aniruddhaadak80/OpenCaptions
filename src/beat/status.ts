import { useSyncExternalStore } from 'react'

/** Runtime (non-persisted) state of the beat analysis, shown in the Audio panel. */
export interface BeatStatus {
  state: 'idle' | 'working' | 'ready' | 'error' | 'none'
}

let state: BeatStatus = { state: 'idle' }
const listeners = new Set<() => void>()

export function getBeatStatus(): BeatStatus {
  return state
}

export function setBeatStatus(next: BeatStatus): void {
  if (next.state === state.state) return
  state = next
  listeners.forEach((l) => l())
}

export function useBeatStatus(): BeatStatus['state'] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => {
        listeners.delete(l)
      }
    },
    () => state.state,
    () => state.state,
  )
}
