/**
 * The on-device LLM as the rest of the app sees it: opt-in state, which model fits this
 * device, whether it is downloaded, and a `Generate` function that is only handed out when the
 * model is ready. Nothing in here downloads anything unless `downloadModel` is called (the
 * "Download" button in the AI panel).
 */
import { aiStore } from '../store'
import { createStore, useStore } from '../../state/store'
import type { EngineProgress } from '../../engine/types'
import { disposeAi, generateText, loadLlm, setDefaultLlmTarget } from '../client'
import { detectCapability } from './capability'
import { LLM_TIERS, NO_GPU, onnxFile, resolvePlan, type LlmCapability, type LlmPlan, type TierChoice } from './tiers'
import type { Generate } from './tasks'

export type ModelStatus = 'unknown' | 'absent' | 'downloading' | 'cached' | 'ready' | 'error'

export interface LlmState {
  /** User opted in to the on-device LLM (persisted). */
  enabled: boolean
  /** Auto / Fast (0.5B) / Quality (1.5B) (persisted). */
  choice: TierChoice
  /** Probed capability (null until probed). */
  cap: LlmCapability | null
  /** The model the choice resolves to on this device. */
  plan: LlmPlan | null
  status: ModelStatus
  progress: EngineProgress | null
  error: string | null
}

const K_ENABLED = 'oc:ai-llm'
const K_CHOICE = 'oc:ai-llm-tier'
const K_READY = 'oc:ai-llm-ready:'

function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function write(key: string, value: string | null): void {
  try {
    if (value == null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    /* private mode */
  }
}

function initialChoice(): TierChoice {
  const v = read(K_CHOICE)
  return v === 'small' || v === 'large' ? v : 'auto'
}

export const llmStore = createStore<LlmState>({
  enabled: read(K_ENABLED) === '1',
  choice: initialChoice(),
  cap: null,
  plan: null,
  status: 'unknown',
  progress: null,
  error: null,
})

export function useLlm<S>(selector: (s: LlmState) => S): S {
  return useStore(llmStore, selector)
}

function patch(p: Partial<LlmState>): void {
  llmStore.set((s) => ({ ...s, ...p }))
  syncLegacy()
}

/** `aiStore.llm` / `llmDevice` predate this module; other features read them, so keep them in step. */
function syncLegacy(): void {
  const s = llmStore.get()
  const usable = s.enabled && (s.status === 'cached' || s.status === 'ready') && !!s.plan
  const a = aiStore.get()
  const device = s.plan?.device ?? a.llmDevice
  if (a.llm !== usable || a.llmDevice !== device) aiStore.set((x) => ({ ...x, llm: usable, llmDevice: device }))
  setDefaultLlmTarget(s.plan ? { device: s.plan.device, tier: s.plan.tier, dtype: s.plan.dtype } : null)
}

const planKey = (p: LlmPlan) => `${LLM_TIERS[p.tier].id}|${p.dtype}`

/** Cache keys transformers.js and the PWA service worker store model files under. */
const CACHE_NAMES = ['transformers-cache', 'oc-models']

function modelUrl(p: LlmPlan, file: string): string {
  return `https://huggingface.co/${LLM_TIERS[p.tier].id}/resolve/main/${file}`
}

/** Is the plan's main ONNX file in the browser cache? (No network.) */
export async function isPlanCached(p: LlmPlan): Promise<boolean> {
  if (typeof caches === 'undefined') return read(K_READY + planKey(p)) === '1'
  try {
    for (const name of CACHE_NAMES) {
      if (!(await caches.has(name))) continue
      const c = await caches.open(name)
      if (await c.match(modelUrl(p, onnxFile(p.dtype)))) return true
    }
  } catch {
    /* storage blocked */
  }
  return false
}

let refreshSeq = 0

/** Probe the device (once), resolve the plan and check the cache. Safe to call often. */
export async function refreshLlm(): Promise<void> {
  const seq = ++refreshSeq
  const cap = llmStore.get().cap ?? (await detectCapability().catch(() => NO_GPU))
  const plan = resolvePlan(llmStore.get().choice, cap)
  const busy = llmStore.get().status === 'downloading'
  if (busy) {
    patch({ cap })
    return
  }
  const cached = await isPlanCached(plan)
  if (seq !== refreshSeq) return
  const prev = llmStore.get()
  const samePlan = prev.plan && planKey(prev.plan) === planKey(plan) && prev.plan.device === plan.device
  const status: ModelStatus = samePlan && prev.status === 'ready' ? 'ready' : cached ? 'cached' : 'absent'
  patch({ cap, plan, status, error: samePlan ? prev.error : null })
}

export function setLlmEnabled(enabled: boolean): void {
  write(K_ENABLED, enabled ? '1' : '0')
  patch({ enabled })
  if (enabled) void refreshLlm()
}

export function setLlmChoice(choice: TierChoice): void {
  write(K_CHOICE, choice)
  patch({ choice })
  void refreshLlm()
}

let download: AbortController | null = null

/** Download and initialise the planned model (the only path that fetches weights). */
export async function downloadModel(): Promise<boolean> {
  const s = llmStore.get()
  if (!s.plan || s.status === 'downloading') return false
  const plan = s.plan
  download = new AbortController()
  patch({ status: 'downloading', progress: { stage: 'download', progress: 0 }, error: null })
  try {
    await loadLlm({ device: plan.device, tier: plan.tier, dtype: plan.dtype }, (progress) => patch({ progress }), download.signal)
    write(K_READY + planKey(plan), '1')
    patch({ status: 'ready', progress: null })
    return true
  } catch (err) {
    const aborted = (err as Error).name === 'AbortError'
    const cached = await isPlanCached(plan)
    patch({ status: cached ? 'cached' : 'absent', progress: null, error: aborted ? null : (err as Error).message || 'Download failed' })
    return false
  } finally {
    download = null
  }
}

export function cancelDownload(): void {
  download?.abort()
}

/** Free the model from memory (it stays downloaded). */
export function unloadModel(): void {
  disposeAi()
  if (llmStore.get().status === 'ready') patch({ status: 'cached' })
}

/** Remove the planned model's files from every cache. */
export async function deleteModel(): Promise<void> {
  const plan = llmStore.get().plan
  disposeAi()
  if (plan) {
    write(K_READY + planKey(plan), null)
    if (typeof caches !== 'undefined') {
      const prefix = `https://huggingface.co/${LLM_TIERS[plan.tier].id}/`
      for (const name of CACHE_NAMES) {
        try {
          if (!(await caches.has(name))) continue
          const c = await caches.open(name)
          for (const req of await c.keys()) if (req.url.startsWith(prefix)) await c.delete(req)
        } catch {
          /* ignore */
        }
      }
    }
  }
  await refreshLlm()
}

export interface LlmRun {
  onProgress?: (p: EngineProgress) => void
  signal?: AbortSignal
}

/**
 * The model as a `Generate` function, or null when the user hasn't opted in or the model
 * isn't downloaded yet (callers then use the rule-based path).
 */
export function readyGenerate(run: LlmRun = {}): Generate | null {
  const s = llmStore.get()
  if (!s.enabled || !s.plan || (s.status !== 'cached' && s.status !== 'ready')) return null
  const plan = s.plan
  return async (messages, { maxNewTokens }) => {
    const out = await generateText(messages, { device: plan.device, tier: plan.tier, dtype: plan.dtype, maxNewTokens, onProgress: run.onProgress, signal: run.signal })
    if (llmStore.get().status === 'cached') patch({ status: 'ready' })
    return out
  }
}

/**
 * Run an LLM step and fall back to `fallback` on any failure other than a user cancel. A
 * model that fails to load (e.g. out of GPU memory) is reported once in the panel.
 */
export async function withFallback<T>(step: () => Promise<T>, fallback: T): Promise<{ value: T; failed: boolean }> {
  try {
    return { value: await step(), failed: false }
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err
    patch({ error: (err as Error).message || 'The AI model failed' })
    return { value: fallback, failed: true }
  }
}

// Keep the legacy flags right from the start (a stale `oc:ai-llm=1` alone must not enable the LLM).
syncLegacy()
