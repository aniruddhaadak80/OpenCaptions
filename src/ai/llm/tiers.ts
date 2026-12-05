/**
 * On-device LLM tiers. Both models are Apache-2.0 (Qwen2.5 Instruct, ONNX exports by
 * onnx-community) and only ever downloaded after the user presses "Download" in the AI panel.
 *
 *  - `small`  Qwen2.5-0.5B-Instruct: WebGPU (q4f16, or q4 without shader-f16) or CPU/WASM (q8).
 *  - `large`  Qwen2.5-1.5B-Instruct: WebGPU with shader-f16 only (q4f16). Noticeably better
 *             titles and ratings; too slow on CPU to be worth offering there.
 *
 * Anything the model writes is validated (see ./tasks.ts); when there is no model, or the
 * output doesn't validate, the rule-based result is used instead.
 */
import type { Device } from '../../engine/types'

export type LlmTier = 'small' | 'large'
export type LlmDtype = 'q4f16' | 'q4' | 'q8'

export interface TierSpec {
  tier: LlmTier
  /** Hugging Face repo id (ONNX weights for transformers.js). */
  id: string
  /** Human name for the UI. */
  label: string
  params: string
  license: 'Apache-2.0'
  /** One-time download in decimal MB per dtype (model file + tokenizer/config, ~11 MB). */
  sizeMB: Partial<Record<LlmDtype, number>>
  /** Devices this tier is offered on. */
  devices: readonly Device[]
  /** Weight of the model's 0-10 rating when blended into the heuristic clip score. */
  blend: number
}

export const LLM_TIERS: Record<LlmTier, TierSpec> = {
  small: {
    tier: 'small',
    id: 'onnx-community/Qwen2.5-0.5B-Instruct',
    label: 'Qwen2.5 0.5B',
    params: '0.5B',
    license: 'Apache-2.0',
    // model_q4f16.onnx 483.0 MB, model_q4.onnx 786.2 MB, model_quantized.onnx 512.1 MB (+ 11.5 MB tokenizer/config)
    sizeMB: { q4f16: 495, q4: 798, q8: 524 },
    devices: ['webgpu', 'wasm'],
    blend: 0.25,
  },
  large: {
    tier: 'large',
    id: 'onnx-community/Qwen2.5-1.5B-Instruct',
    label: 'Qwen2.5 1.5B',
    params: '1.5B',
    license: 'Apache-2.0',
    // model_q4f16.onnx 1221.9 MB (+ 11.5 MB tokenizer/config)
    sizeMB: { q4f16: 1233 },
    devices: ['webgpu'],
    blend: 0.35,
  },
}

/** What the browser can do, probed without downloading anything (see ./capability.ts). */
export interface LlmCapability {
  webgpu: boolean
  /** WebGPU adapter exposes `shader-f16` (needed for q4f16 weights). */
  f16: boolean
  /** Adapter `maxBufferSize` in bytes (0 when unknown). */
  maxBufferSize: number
  /** `navigator.deviceMemory` in GB (capped at 8 by browsers), or null when unknown. */
  deviceMemoryGB: number | null
}

export const NO_GPU: LlmCapability = { webgpu: false, f16: false, maxBufferSize: 0, deviceMemoryGB: null }

/** A concrete way to run a tier on this device. */
export interface LlmPlan {
  tier: LlmTier
  device: Device
  dtype: LlmDtype
  sizeMB: number
}

/** Why a tier can't run here (for the UI), or null when it can. */
export type TierBlock = 'needsWebgpu' | 'needsF16' | 'lowMemory' | null

const GB = 1024 ** 3

export function tierBlock(tier: LlmTier, cap: LlmCapability): TierBlock {
  if (tier === 'small') return null
  if (!cap.webgpu) return 'needsWebgpu'
  if (!cap.f16) return 'needsF16'
  // 1.5B q4f16 needs a ~1.2 GB weight buffer; reject adapters / devices that clearly can't hold it.
  if (cap.maxBufferSize > 0 && cap.maxBufferSize < 1 * GB) return 'lowMemory'
  if (cap.deviceMemoryGB != null && cap.deviceMemoryGB < 4) return 'lowMemory'
  return null
}

/** How a tier would run on this device, or null when it can't. */
export function planFor(tier: LlmTier, cap: LlmCapability): LlmPlan | null {
  if (tierBlock(tier, cap)) return null
  const spec = LLM_TIERS[tier]
  let device: Device = cap.webgpu ? 'webgpu' : 'wasm'
  if (!spec.devices.includes(device)) return null
  let dtype: LlmDtype = device === 'webgpu' ? (cap.f16 ? 'q4f16' : 'q4') : 'q8'
  // 0.5B in plain q4 on a GPU without f16 is bigger than q8 on CPU and barely faster: use CPU.
  if (tier === 'small' && device === 'webgpu' && !cap.f16) {
    device = 'wasm'
    dtype = 'q8'
  }
  const sizeMB = spec.sizeMB[dtype]
  return sizeMB ? { tier, device, dtype, sizeMB } : null
}

/** User choice in the AI panel: a fixed tier, or let us pick. */
export type TierChoice = 'auto' | LlmTier

/** Best tier for this device: large when it can run, otherwise small. */
export function recommendedTier(cap: LlmCapability): LlmTier {
  return planFor('large', cap) ? 'large' : 'small'
}

/** Resolve the user's choice to a runnable plan (falls back large -> small). */
export function resolvePlan(choice: TierChoice, cap: LlmCapability): LlmPlan {
  const want = choice === 'auto' ? recommendedTier(cap) : choice
  return planFor(want, cap) ?? (planFor('small', cap) as LlmPlan)
}

/** Name of the main ONNX file transformers.js fetches for a dtype. */
export function onnxFile(dtype: LlmDtype): string {
  return dtype === 'q8' ? 'onnx/model_quantized.onnx' : `onnx/model_${dtype}.onnx`
}

export function isTier(v: unknown): v is LlmTier {
  return v === 'small' || v === 'large'
}

export function isDtype(v: unknown): v is LlmDtype {
  return v === 'q4f16' || v === 'q4' || v === 'q8'
}
