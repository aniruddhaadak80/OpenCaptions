import { createStore, useStore } from '../state/store'
import type { Chapter } from './chapters'

/** Generated chapters and description for the open project (kept while panels switch). */
export interface PublishState {
  projectId: string | null
  chapters: Chapter[] | null
  description: string
  /** LLM summary (null = heuristic). */
  summary: string | null
  /** Whether the last run used the local LLM for titles. */
  llmUsed: boolean
}

export const publishStore = createStore<PublishState>({ projectId: null, chapters: null, description: '', summary: null, llmUsed: false })

export function usePublish<S>(selector: (s: PublishState) => S): S {
  return useStore(publishStore, selector)
}

export function setPublish(patch: Partial<PublishState>): void {
  publishStore.set((s) => ({ ...s, ...patch }))
}

export function syncPublishProject(projectId: string | null): void {
  if (publishStore.get().projectId !== projectId) publishStore.set({ projectId, chapters: null, description: '', summary: null, llmUsed: false })
}
