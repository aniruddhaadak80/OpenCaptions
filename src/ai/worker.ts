/**
 * AI tools worker: on-device translation (Opus-MT / NLLB-200) and an optional small instruct
 * LLM, via transformers.js. Separate from the Whisper worker so neither blocks the other
 * and each can be freed independently.
 */
import { env, InterruptableStoppingCriteria, pipeline, TextStreamer } from '@huggingface/transformers'
import ortWasmMjs from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url'
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import type { Device, EngineProgress } from '../engine/types'
import { TRANSLATION_DTYPE } from './models'
import { LLM_TIERS, type LlmDtype, type LlmTier } from './llm/tiers'
import { isAiRequest } from './protocol-guard'
import type { AiRequest, AiResponse, ChatMessage, LlmTarget } from './protocol'
import type { TranslationModel } from './translate'

const ctx = self as unknown as {
  postMessage(msg: AiResponse): void
  onmessage: ((e: MessageEvent<AiRequest>) => void) | null
}

// Weights only ever come from the Hugging Face hub (no local/custom hosts); prompts never leave the worker.
env.allowLocalModels = false
const onnxWasm = env.backends.onnx.wasm as { wasmPaths?: unknown } | undefined
if (onnxWasm) onnxWasm.wasmPaths = { mjs: ortWasmMjs, wasm: ortWasm }

interface Disposable {
  dispose(): Promise<void>
}
type Translator = Disposable & ((texts: string[], opts?: Record<string, unknown>) => Promise<{ translation_text: string }[]>)
type Generator = Disposable & { tokenizer: unknown } &
  ((messages: ChatMessage[], opts?: Record<string, unknown>) => Promise<{ generated_text: string | ChatMessage[] }[]>)

let translator: { key: string; pipe: Translator } | null = null
/** One LLM at a time: switching tier/device/dtype disposes the previous one (no leaked GPU buffers). */
let generator: { key: string; device: Device; pipe: Generator } | null = null
let queue: Promise<unknown> = Promise.resolve()
const stopper = new InterruptableStoppingCriteria()

function progress(id: number, stage: string) {
  return (info: { status: string; progress?: number; file?: string; loaded?: number; total?: number }) => {
    let p: EngineProgress | null = null
    if (info.status === 'progress_total') {
      // detail = "loaded/total" bytes, so the UI can show "312 / 1,233 MB".
      const bytes = typeof info.loaded === 'number' && typeof info.total === 'number' && info.total > 0 ? `${info.loaded}/${info.total}` : undefined
      p = { stage, progress: (info.progress ?? 0) / 100, detail: bytes }
    }
    else if (info.status === 'ready') p = { stage: 'load', progress: 1 }
    if (p) ctx.postMessage({ id, type: 'progress', progress: p })
  }
}

async function hasWebGPU(): Promise<boolean> {
  const gpu = (navigator as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu
  if (!gpu) return false
  try {
    return (await gpu.requestAdapter()) != null
  } catch {
    return false
  }
}

async function getTranslator(model: TranslationModel, id: number): Promise<Translator> {
  if (translator?.key === model.id) return translator.pipe
  await translator?.pipe.dispose().catch(() => undefined)
  translator = null
  const pipe = (await pipeline('translation', model.id, {
    device: 'wasm',
    dtype: TRANSLATION_DTYPE as never,
    progress_callback: progress(id, 'download') as never,
  })) as unknown as Translator
  translator = { key: model.id, pipe }
  return pipe
}

function resolveTarget(t: LlmTarget): { tier: LlmTier; device: Device; dtype: LlmDtype; id: string } {
  const tier: LlmTier = t.tier ?? 'small'
  const dtype: LlmDtype = t.dtype ?? (t.device === 'webgpu' ? 'q4f16' : 'q8')
  return { tier, device: t.device, dtype, id: LLM_TIERS[tier].id }
}

async function getGenerator(target: LlmTarget, id: number): Promise<{ key: string; device: Device; pipe: Generator }> {
  const want = resolveTarget(target)
  if (want.device === 'webgpu' && !(await hasWebGPU())) throw new Error('WebGPU is not available in this browser')
  const key = `${want.id}|${want.device}|${want.dtype}`
  if (generator?.key === key) return generator
  await generator?.pipe.dispose().catch(() => undefined)
  generator = null
  const pipe = (await pipeline('text-generation', want.id, {
    device: want.device,
    dtype: want.dtype as never,
    progress_callback: progress(id, 'download') as never,
  })) as unknown as Generator
  generator = { key, device: want.device, pipe }
  return generator
}

async function translate(req: Extract<AiRequest, { type: 'translate' }>): Promise<string[]> {
  const pipe = await getTranslator(req.model, req.id)
  const opts: Record<string, unknown> = { max_new_tokens: 256 }
  if (req.model.kind === 'nllb') Object.assign(opts, { src_lang: req.model.src, tgt_lang: req.model.tgt })
  // One sentence per call: batched (padded) Marian/NLLB decoding at q8 produces trailing garbage.
  const out: string[] = []
  for (let i = 0; i < req.texts.length; i++) {
    const res = await pipe([req.texts[i]], opts)
    out.push(res[0]?.translation_text ?? '')
    ctx.postMessage({ id: req.id, type: 'progress', progress: { stage: 'translate', progress: (i + 1) / req.texts.length } })
  }
  return out
}

async function generate(req: Extract<AiRequest, { type: 'generate' }>): Promise<string> {
  const { pipe } = await getGenerator(req, req.id)
  ctx.postMessage({ id: req.id, type: 'progress', progress: { stage: 'generate', progress: 0 } })
  stopper.reset()
  let tokens = 0
  const streamer = new TextStreamer(pipe.tokenizer as never, {
    skip_prompt: true,
    token_callback_function: () => {
      tokens++
      if (tokens % 4 === 0)
        ctx.postMessage({ id: req.id, type: 'progress', progress: { stage: 'generate', progress: Math.min(1, tokens / req.maxNewTokens), detail: String(tokens) } })
    },
  })
  const res = await pipe(req.messages, { max_new_tokens: req.maxNewTokens, do_sample: false, streamer, stopping_criteria: stopper })
  const g = res[0]?.generated_text
  if (typeof g === 'string') return g
  return g?.[g.length - 1]?.content ?? ''
}

async function handle(req: AiRequest): Promise<void> {
  try {
    let result: string[] | string | { device: Device } | null
    if (req.type === 'translate') result = await translate(req)
    else if (req.type === 'generate') result = await generate(req)
    else if (req.type === 'load') {
      const g = await getGenerator(req, req.id)
      result = { device: g.device }
    } else if (req.type === 'unload') {
      await translator?.pipe.dispose().catch(() => undefined)
      await generator?.pipe.dispose().catch(() => undefined)
      translator = generator = null
      result = null
    } else result = null
    ctx.postMessage({ id: req.id, type: 'ok', result })
  } catch (err) {
    ctx.postMessage({ id: req.id, type: 'error', message: err instanceof Error ? err.message : String(err) })
  }
}

ctx.onmessage = (e) => {
  // Only the page that spawned this worker may drive it.
  const origin = e.origin
  if (origin !== '' && origin !== self.location.origin) return
  const req: unknown = e.data
  if (!isAiRequest(req)) {
    const id = typeof (req as { id?: unknown } | null)?.id === 'number' ? (req as { id: number }).id : -1
    ctx.postMessage({ id, type: 'error', message: 'Malformed AI request' })
    return
  }
  // Interrupts must not wait behind the generation they are meant to stop.
  if (req.type === 'interrupt') {
    stopper.interrupt()
    ctx.postMessage({ id: req.id, type: 'ok', result: null })
    return
  }
  queue = queue.then(() => handle(req))
}
