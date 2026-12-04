import type { Device, ModelSize } from './types'

/** Whisper checkpoints exported with cross-attention outputs (needed for word timestamps). */
export const MODEL_IDS: Record<ModelSize, string> = {
  tiny: 'onnx-community/whisper-tiny_timestamped',
  base: 'onnx-community/whisper-base_timestamped',
  small: 'onnx-community/whisper-small_timestamped',
  // Oriserve/Whisper-Hindi2Hinglish-Swift (Apache-2.0, whisper-base fine-tune) converted to ONNX with
  // cross-attention outputs for word timestamps by di12355 (Apache-2.0). Prompted with the English token.
  hinglish: 'di12355/whisper-hinglish-swift-onnx',
}

/** Pinned model revisions (others follow `main`). */
export const MODEL_REVISIONS: Partial<Record<ModelSize, string>> = {
  hinglish: '6118804d83d1b63f01f57654f1d9809174e7d7fe',
}

/** Models that only run on the WASM backend (8-bit MatMulInteger decoder). */
export const WASM_ONLY: ReadonlySet<ModelSize> = new Set<ModelSize>(['hinglish'])

/** Whether a model writes Roman-script Hindi (and needs the English language token). */
export function isHinglishModel(model: ModelSize): boolean {
  return model === 'hinglish'
}

/**
 * One-time download size in MB per model/device with the dtypes below
 * (encoder + merged decoder, from the Hugging Face file listing, Dec 2026).
 */
export const MODEL_SIZE_MB: Record<ModelSize, Record<Device, number>> = {
  tiny: { webgpu: 120, wasm: 41 },
  base: { webgpu: 206, wasm: 77 },
  small: { webgpu: 586, wasm: 249 },
  hinglish: { webgpu: 135, wasm: 135 },
}

/** Quantisation per device: fp32 encoder is required for accuracy on WebGPU; q8 is fastest on WASM. */
export function dtypeFor(device: Device, model?: ModelSize): Record<string, string> {
  // The Hinglish export ships an fp32 encoder (8-bit lost accuracy) and only an 8-bit merged decoder.
  if (model === 'hinglish') return { encoder_model: 'fp32', decoder_model_merged: 'q8' }
  return device === 'webgpu'
    ? { encoder_model: 'fp32', decoder_model_merged: 'q4' }
    : { encoder_model: 'q8', decoder_model_merged: 'q8' }
}
