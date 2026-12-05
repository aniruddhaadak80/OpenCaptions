/** Probe WebGPU / memory once, without loading any model. */
import { NO_GPU, type LlmCapability } from './tiers'

interface GpuAdapterLike {
  features?: { has(name: string): boolean }
  limits?: { maxBufferSize?: number }
}
interface GpuLike {
  requestAdapter(opts?: { powerPreference?: string }): Promise<GpuAdapterLike | null>
}

let cached: Promise<LlmCapability> | null = null

/** Read a capability from a `navigator`-like object (exported for tests). */
export async function probeCapability(nav: { gpu?: unknown; deviceMemory?: unknown } | undefined): Promise<LlmCapability> {
  const deviceMemoryGB = typeof nav?.deviceMemory === 'number' && nav.deviceMemory > 0 ? nav.deviceMemory : null
  const gpu = nav?.gpu as GpuLike | undefined
  if (!gpu || typeof gpu.requestAdapter !== 'function') return { ...NO_GPU, deviceMemoryGB }
  try {
    const adapter = await Promise.race([
      gpu.requestAdapter({ powerPreference: 'high-performance' }),
      new Promise<null>((r) => setTimeout(() => r(null), 3000)),
    ])
    if (!adapter) return { ...NO_GPU, deviceMemoryGB }
    const max = Number(adapter.limits?.maxBufferSize ?? 0)
    return {
      webgpu: true,
      f16: !!adapter.features?.has('shader-f16'),
      maxBufferSize: Number.isFinite(max) ? max : 0,
      deviceMemoryGB,
    }
  } catch {
    return { ...NO_GPU, deviceMemoryGB }
  }
}

/** Memoised probe of this browser. */
export function detectCapability(): Promise<LlmCapability> {
  cached ??= probeCapability(typeof navigator === 'undefined' ? undefined : (navigator as never))
  return cached
}
