type GpuNavigator = { gpu?: { requestAdapter(): Promise<unknown> } }

let cached: Promise<boolean> | null = null

/**
 * True when a WebGPU adapter can actually be obtained. `navigator.gpu` alone is not enough:
 * Chrome on Linux, headless browsers and blocklisted GPUs expose it but return no adapter,
 * and the transcription worker then falls back to WebAssembly.
 */
export function detectWebGpu(nav: GpuNavigator | undefined = globalThis.navigator as GpuNavigator | undefined): Promise<boolean> {
  if (nav !== globalThis.navigator) return probe(nav)
  return (cached ??= probe(nav))
}

async function probe(nav: GpuNavigator | undefined): Promise<boolean> {
  if (!nav?.gpu) return false
  try {
    return (await nav.gpu.requestAdapter()) != null
  } catch {
    return false
  }
}
