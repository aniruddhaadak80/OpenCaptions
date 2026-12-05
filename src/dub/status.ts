import { useSyncExternalStore } from 'react'

/** Runtime (non-persisted) state of dubbing, shown in the Dub panel. */
export interface DubStatus {
  /** Last stored clips key (bumps the preview to reload the dub track). */
  clipsKey: string
}

let state: DubStatus = { clipsKey: '' }
const listeners = new Set<() => void>()

export function getDubStatus(): DubStatus {
  return state
}

export function setDubStatus(patch: Partial<DubStatus>): void {
  const next = { ...state, ...patch }
  if ((Object.keys(patch) as (keyof DubStatus)[]).every((k) => next[k] === state[k])) return
  state = next
  listeners.forEach((l) => l())
}

export function useDubStatus<S>(sel: (s: DubStatus) => S): S {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => {
        listeners.delete(l)
      }
    },
    () => sel(state),
    () => sel(state),
  )
}
