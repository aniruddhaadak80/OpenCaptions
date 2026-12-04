import { describe, expect, it } from 'vitest'
import { detectWebGpu } from './webgpu'

describe('detectWebGpu', () => {
  it('is false without navigator.gpu', async () => {
    expect(await detectWebGpu({})).toBe(false)
  })
  it('is false when navigator.gpu exists but no adapter is available (regression: dialog said "WebGPU ✓")', async () => {
    expect(await detectWebGpu({ gpu: { requestAdapter: async () => null } })).toBe(false)
  })
  it('is false when requestAdapter throws', async () => {
    expect(await detectWebGpu({ gpu: { requestAdapter: () => Promise.reject(new Error('blocked')) } })).toBe(false)
  })
  it('is true with an adapter', async () => {
    expect(await detectWebGpu({ gpu: { requestAdapter: async () => ({}) } })).toBe(true)
  })
})
