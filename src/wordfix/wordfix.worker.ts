/**
 * Voice-cloning TTS for the AI word fix (Chatterbox, MIT, via transformers.js). Started only after
 * the user presses Download in the word-fix dialog. The model id is a constant here, never taken
 * from a message, and weights only load from allow-listed hosts.
 */
import { AutoTokenizer, ChatterboxModel, env, Tensor } from '@huggingface/transformers'
import ortWasmMjs from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url'
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import { trimSilence } from '../dub/stretch'
import { isAllowedModelUrl, WORDFIX_MODEL } from './model'
import { isFixRequest, type FixRequest, type FixResponse } from './protocol'

const ctx = self as unknown as {
  postMessage(msg: FixResponse, transfer?: Transferable[]): void
  onmessage: ((e: MessageEvent<unknown>) => void) | null
}

env.allowLocalModels = false
const onnxWasm = env.backends.onnx.wasm as { wasmPaths?: unknown } | undefined
if (onnxWasm) onnxWasm.wasmPaths = { mjs: ortWasmMjs, wasm: ortWasm }

type Speaker = Record<string, unknown>
interface Loaded {
  model: {
    encode_speech(audio: Tensor): Promise<Speaker>
    generate(params: Record<string, unknown>): Promise<unknown>
    dispose(): Promise<unknown>
  }
  tokenizer: (text: string) => Record<string, unknown>
}
let loaded: Promise<Loaded> | null = null
let queue: Promise<unknown> = Promise.resolve()

function progress(id: number) {
  return (info: { status: string; progress?: number }) => {
    if (info.status === 'progress_total') ctx.postMessage({ id, type: 'progress', progress: { stage: 'download', progress: (info.progress ?? 0) / 100 } })
  }
}

async function hasWebGpu(): Promise<boolean> {
  const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu
  if (!gpu) return false
  try {
    return !!(await gpu.requestAdapter())
  } catch {
    return false
  }
}

async function load(id: number): Promise<Loaded> {
  // Defence in depth on top of the CSP: refuse a hub host that is not on the allow-list.
  if (!isAllowedModelUrl(`${env.remoteHost.replace(/\/+$/, '')}/${WORDFIX_MODEL.id}`)) throw new Error('Model host is not allowed')
  const opts = (device: 'webgpu' | 'wasm') => ({ dtype: WORDFIX_MODEL.dtype as never, device, progress_callback: progress(id) as never })
  const tokenizer = await AutoTokenizer.from_pretrained(WORDFIX_MODEL.id, { progress_callback: progress(id) as never })
  let model: unknown
  if (await hasWebGpu()) {
    try {
      model = await ChatterboxModel.from_pretrained(WORDFIX_MODEL.id, opts('webgpu'))
    } catch {
      model = null
    }
  }
  model ??= await ChatterboxModel.from_pretrained(WORDFIX_MODEL.id, opts('wasm'))
  return { model: model as Loaded['model'], tokenizer: tokenizer as unknown as Loaded['tokenizer'] }
}

function getModel(id: number): Promise<Loaded> {
  loaded ??= load(id).catch((err) => {
    loaded = null
    throw err
  })
  return loaded
}

async function speak(req: Extract<FixRequest, { type: 'speak' }>): Promise<Float32Array> {
  const { model, tokenizer } = await getModel(req.id)
  ctx.postMessage({ id: req.id, type: 'progress', progress: { stage: 'speak', progress: 0.1 } })
  const ref = new Tensor('float32', req.reference, [1, req.reference.length])
  const speaker = await model.encode_speech(ref)
  ctx.postMessage({ id: req.id, type: 'progress', progress: { stage: 'speak', progress: 0.3 } })
  const inputs = tokenizer(req.text)
  // ~25 speech tokens per second; a short phrase never needs more than ~10 s.
  const out = (await model.generate({ ...inputs, ...speaker, exaggeration: req.exaggeration, max_new_tokens: 256 })) as { data: Float32Array }
  ctx.postMessage({ id: req.id, type: 'progress', progress: { stage: 'speak', progress: 1 } })
  return new Float32Array(trimSilence(out.data, WORDFIX_MODEL.sampleRate))
}

async function handle(req: FixRequest): Promise<void> {
  try {
    if (req.type === 'unload') {
      const m = await loaded?.catch(() => null)
      await m?.model.dispose().catch(() => undefined)
      loaded = null
      ctx.postMessage({ id: req.id, type: 'ok', result: null })
      return
    }
    if (req.type === 'load') {
      await getModel(req.id)
      ctx.postMessage({ id: req.id, type: 'ok', result: null })
      return
    }
    const audio = await speak(req)
    ctx.postMessage({ id: req.id, type: 'ok', result: { sampleRate: WORDFIX_MODEL.sampleRate, audio } }, [audio.buffer as ArrayBuffer])
  } catch (err) {
    ctx.postMessage({ id: req.id, type: 'error', message: err instanceof Error ? err.message : String(err) })
  }
}

ctx.onmessage = (e) => {
  // Only the page that spawned this worker may drive it.
  const origin = e.origin
  if (origin !== '' && origin !== self.location.origin) return
  const req: unknown = e.data
  if (!isFixRequest(req)) {
    const id = typeof (req as { id?: unknown } | null)?.id === 'number' ? (req as { id: number }).id : -1
    ctx.postMessage({ id, type: 'error', message: 'Malformed word-fix request' })
    return
  }
  queue = queue.then(() => handle(req))
}
