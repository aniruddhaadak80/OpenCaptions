import type { Device } from '../engine/types'
import { createStore, useStore } from '../state/store'
import type { Clip } from './clips'
import type { ClipMetadata } from './metadata'
import type { Source } from './llm/tasks'

export interface AiState {
  /** Project the results below belong to. */
  projectId: string | null
  clips: Clip[] | null
  /** Per clip id; `source` says whether the on-device LLM or the rules wrote it. */
  metadata: Record<string, ClipMetadata & { source?: Source }>
  /**
   * The local LLM is opted in AND downloaded, so AI actions may use it. Derived from
   * ./llm/engine.ts (which owns the opt-in, model choice and download state); read-only here.
   */
  llm: boolean
  llmDevice: Device
}

export const aiStore = createStore<AiState>({ projectId: null, clips: null, metadata: {}, llm: false, llmDevice: 'webgpu' })

export function useAi<S>(selector: (s: AiState) => S): S {
  return useStore(aiStore, selector)
}

export function setAi(patch: Partial<AiState>): void {
  aiStore.set((s) => ({ ...s, ...patch }))
}

/** Clear per-project results when another project is opened. */
export function syncAiProject(projectId: string | null): void {
  if (aiStore.get().projectId !== projectId) setAi({ projectId, clips: null, metadata: {} })
}
