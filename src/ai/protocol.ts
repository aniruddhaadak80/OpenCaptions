import type { Device, EngineProgress } from '../engine/types'
import type { LlmDtype, LlmTier } from './llm/tiers'
import type { TranslationModel } from './translate'

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

/** Which LLM to run and how. The worker maps `tier` to a fixed model id (never a free-form id). */
export interface LlmTarget {
  device: Device
  /** Defaults to 'small'. */
  tier?: LlmTier
  /** Defaults to q4f16 on WebGPU and q8 on WASM. */
  dtype?: LlmDtype
}

/** Main thread -> AI worker. */
export type AiRequest =
  | { id: number; type: 'translate'; model: TranslationModel; texts: string[] }
  | ({ id: number; type: 'generate'; messages: ChatMessage[]; maxNewTokens: number } & LlmTarget)
  /** Download (if needed) and initialise the LLM without generating anything. */
  | ({ id: number; type: 'load' } & LlmTarget)
  /** Stop the running generation early (handled immediately, outside the job queue). */
  | { id: number; type: 'interrupt' }
  | { id: number; type: 'unload' }

/** AI worker -> main thread. */
export type AiResponse =
  | { id: number; type: 'progress'; progress: EngineProgress }
  | { id: number; type: 'ok'; result: string[] | string | { device: Device } | null }
  | { id: number; type: 'error'; message: string }
