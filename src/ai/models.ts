/**
 * On-device models used by the AI tools. Nothing here is downloaded until the user runs the
 * matching feature; weights are then cached by the browser (and the PWA's hub cache rule).
 * The instruct LLM tiers (0.5B / 1.5B) live in ./llm/tiers.ts.
 */
import type { Device } from '../engine/types'
import { LLM_TIERS, planFor } from './llm/tiers'

/** Small instruct LLM (the `small` tier). Kept for callers that predate the tier table. */
export const LLM_ID = LLM_TIERS.small.id

/** One-time download in MB of the small tier per device. */
export const LLM_SIZE_MB: Record<Device, number> = {
  webgpu: planFor('small', { webgpu: true, f16: true, maxBufferSize: 0, deviceMemoryGB: null })?.sizeMB ?? 0,
  wasm: planFor('small', { webgpu: false, f16: false, maxBufferSize: 0, deviceMemoryGB: null })?.sizeMB ?? 0,
}

/** q4f16 is fast on WebGPU; q8 is the best size/speed trade-off on WASM. */
export function llmDtype(device: Device): string {
  return device === 'webgpu' ? 'q4f16' : 'q8'
}

/** Translation models always run q8 on WASM: small encoder-decoders gain little from WebGPU. */
export const TRANSLATION_DTYPE = 'q8'
