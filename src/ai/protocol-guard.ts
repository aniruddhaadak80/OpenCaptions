/** Shape checks for messages the AI worker accepts (kept out of worker.ts so they are unit-testable). */
import { isIdRequest, isRecord, isStringArray } from '../lib/worker-message'
import { isDtype, isTier } from './llm/tiers'
import type { AiRequest, ChatMessage } from './protocol'
import type { TranslationModel } from './translate'

const ROLES: readonly string[] = ['system', 'user', 'assistant']
/** Generous caps: a prompt is a few KB; anything far larger is a bug or abuse. */
const MAX_MESSAGES = 16
const MAX_CHARS = 32_000
export const MAX_NEW_TOKENS = 1024

function isTranslationModel(v: unknown): v is TranslationModel {
  if (!isRecord(v) || typeof v.id !== 'string' || typeof v.sizeMB !== 'number') return false
  if (v.kind === 'opus') return true
  return v.kind === 'nllb' && typeof v.src === 'string' && typeof v.tgt === 'string'
}

export function isChatMessages(v: unknown): v is ChatMessage[] {
  if (!Array.isArray(v) || !v.length || v.length > MAX_MESSAGES) return false
  let chars = 0
  for (const m of v) {
    if (!isRecord(m) || typeof m.role !== 'string' || !ROLES.includes(m.role) || typeof m.content !== 'string') return false
    chars += m.content.length
  }
  return chars <= MAX_CHARS
}

function isTarget(v: Record<string, unknown>): boolean {
  if (v.device !== 'webgpu' && v.device !== 'wasm') return false
  if (v.tier !== undefined && !isTier(v.tier)) return false
  if (v.dtype !== undefined && !isDtype(v.dtype)) return false
  // The 1.5B tier is WebGPU-only (see ./llm/tiers.ts).
  if (v.tier === 'large' && v.device !== 'webgpu') return false
  return true
}

/** Accept only the request shapes in ./protocol. */
export function isAiRequest(v: unknown): v is AiRequest {
  if (!isIdRequest(v, ['translate', 'generate', 'load', 'interrupt', 'unload'] as const)) return false
  if (v.type === 'unload' || v.type === 'interrupt') return true
  if (v.type === 'translate') return isTranslationModel(v.model) && isStringArray(v.texts)
  if (v.type === 'load') return isTarget(v)
  return (
    isTarget(v) &&
    isChatMessages(v.messages) &&
    typeof v.maxNewTokens === 'number' &&
    Number.isInteger(v.maxNewTokens) &&
    v.maxNewTokens >= 1 &&
    v.maxNewTokens <= MAX_NEW_TOKENS
  )
}
