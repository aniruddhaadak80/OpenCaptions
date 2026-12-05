/**
 * On-device text-to-speech for dubbing (transformers.js, WASM):
 * - Kokoro-82M (Apache-2.0) for English and Hindi, phonemes from `phonemize` (MIT) and our own
 *   Devanagari rules. No espeak-ng (GPL) anywhere.
 * - MMS-TTS VITS (CC-BY-NC-4.0, opt-in in the UI) for Bengali and other languages.
 * Model ids come from our catalog, never from the message.
 */
import { AutoTokenizer, env, pipeline, StyleTextToSpeech2Model, Tensor } from '@huggingface/transformers'
import ortWasmMjs from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url'
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import { englishToKokoro } from './g2p-en'
import { hindiToIpa } from './g2p-hi'
import { isTtsRequest, type TtsRequest, type TtsResponse, type TtsResult } from './protocol'
import { trimSilence } from './stretch'
import { KOKORO, KOKORO_DTYPE, KOKORO_VOICES, mmsModel } from './voices'

const ctx = self as unknown as {
  postMessage(msg: TtsResponse, transfer?: Transferable[]): void
  onmessage: ((e: MessageEvent<unknown>) => void) | null
}

env.allowLocalModels = false
const onnxWasm = env.backends.onnx.wasm as { wasmPaths?: unknown } | undefined
if (onnxWasm) onnxWasm.wasmPaths = { mjs: ortWasmMjs, wasm: ortWasm }

type Progress = (info: { status: string; progress?: number }) => void
function progress(id: number): Progress {
  return (info) => {
    if (info.status === 'progress_total') ctx.postMessage({ id, type: 'progress', progress: { stage: 'download', progress: (info.progress ?? 0) / 100 } })
  }
}

interface Kokoro {
  model: (inputs: Record<string, unknown>) => Promise<{ waveform: { data: Float32Array } }>
  tokenizer: (text: string, o: { truncation: boolean }) => { input_ids: { dims: number[] } }
  dispose: () => Promise<unknown>
}
let kokoro: Kokoro | null = null
const voices = new Map<string, Float32Array>()
type Vits = ((text: string) => Promise<{ audio: Float32Array; sampling_rate: number }>) & { dispose(): Promise<void> }
let mms: { lang: string; pipe: Vits } | null = null
let g2pEn: ((t: string) => string) | null = null
let queue: Promise<unknown> = Promise.resolve()

async function getKokoro(id: number): Promise<Kokoro> {
  if (kokoro) return kokoro
  const [model, tokenizer] = await Promise.all([
    StyleTextToSpeech2Model.from_pretrained(KOKORO.model, { dtype: KOKORO_DTYPE as never, device: 'wasm', progress_callback: progress(id) as never }),
    AutoTokenizer.from_pretrained(KOKORO.model, { progress_callback: progress(id) as never }),
  ])
  kokoro = {
    model: model as unknown as Kokoro['model'],
    tokenizer: tokenizer as unknown as Kokoro['tokenizer'],
    dispose: () => model.dispose(),
  }
  return kokoro
}

async function getVoice(name: string): Promise<Float32Array> {
  // Only catalogued voices are fetched: the file name comes from the catalogue, never the message.
  const known = KOKORO_VOICES.find((v) => v.id === name)
  if (!known) throw new Error(`Unknown voice ${name}`)
  const hit = voices.get(known.id)
  if (hit) return hit
  const url = `https://huggingface.co/${KOKORO.model}/resolve/main/voices/${known.id}.bin`
  let buf: ArrayBuffer | null = null
  const cache: Cache | null = await caches.open('oc-models').catch(() => null)
  try {
    const r = await cache?.match(url)
    if (r) buf = await r.arrayBuffer()
  } catch {
    buf = null
  }
  if (!buf) {
    const r = await fetch(url)
    if (!r.ok) throw new Error(`Voice ${name} failed to download (${r.status})`)
    buf = await r.arrayBuffer()
    await cache?.put(url, new Response(buf.slice(0))).catch(() => undefined)
  }
  const v = new Float32Array(buf)
  voices.set(known.id, v)
  return v
}

async function englishG2p(): Promise<(t: string) => string> {
  if (g2pEn) return g2pEn
  const { phonemize } = await import('phonemize')
  g2pEn = (t: string) => String(phonemize(t))
  return g2pEn
}

async function phonemes(text: string, lang: string): Promise<string> {
  const en = await englishG2p()
  if (lang === 'hi') return hindiToIpa(text, (w) => englishToKokoro(w, en))
  return englishToKokoro(text, en)
}

async function speakKokoro(req: Extract<TtsRequest, { type: 'speak' }>): Promise<TtsResult> {
  const k = await getKokoro(req.id)
  const style = await getVoice(req.voice)
  const clips: Float32Array[] = []
  for (let i = 0; i < req.texts.length; i++) {
    const ph = await phonemes(req.texts[i], req.lang)
    if (!ph.trim()) clips.push(new Float32Array(0))
    else {
      const { input_ids } = k.tokenizer(ph, { truncation: true })
      const n = Math.min(Math.max((input_ids.dims.at(-1) ?? 2) - 2, 0), 509)
      const { waveform } = await k.model({
        input_ids,
        style: new Tensor('float32', style.slice(n * 256, n * 256 + 256), [1, 256]),
        speed: new Tensor('float32', [1], [1]),
      })
      clips.push(new Float32Array(trimSilence(waveform.data, KOKORO.sampleRate)))
    }
    ctx.postMessage({ id: req.id, type: 'progress', progress: { stage: 'speak', progress: (i + 1) / req.texts.length } })
  }
  return { sampleRate: KOKORO.sampleRate, clips }
}

async function speakMms(req: Extract<TtsRequest, { type: 'speak' }>): Promise<TtsResult> {
  const m = mmsModel(req.lang)
  if (!m) throw new Error(`No MMS voice for ${req.lang}`)
  if (mms?.lang !== m.lang) {
    await mms?.pipe.dispose().catch(() => undefined)
    mms = null
    const pipe = (await pipeline('text-to-speech', m.model, {
      device: 'wasm',
      dtype: (m.quantized ? 'q8' : 'fp32') as never,
      ...(m.rootOnnx ? { subfolder: '' } : {}),
      progress_callback: progress(req.id) as never,
    })) as unknown as Vits
    mms = { lang: m.lang, pipe }
  }
  const clips: Float32Array[] = []
  let sampleRate = 16000
  for (let i = 0; i < req.texts.length; i++) {
    const text = req.texts[i].trim()
    if (!text) clips.push(new Float32Array(0))
    else {
      const out = await mms.pipe(text)
      sampleRate = out.sampling_rate
      clips.push(new Float32Array(trimSilence(out.audio, sampleRate)))
    }
    ctx.postMessage({ id: req.id, type: 'progress', progress: { stage: 'speak', progress: (i + 1) / req.texts.length } })
  }
  return { sampleRate, clips }
}

async function handle(req: TtsRequest): Promise<void> {
  try {
    if (req.type === 'unload') {
      await kokoro?.dispose().catch(() => undefined)
      await mms?.pipe.dispose().catch(() => undefined)
      kokoro = null
      mms = null
      ctx.postMessage({ id: req.id, type: 'ok', result: null })
      return
    }
    const result = req.engine === 'kokoro' ? await speakKokoro(req) : await speakMms(req)
    ctx.postMessage({ id: req.id, type: 'ok', result }, result.clips.map((c) => c.buffer as ArrayBuffer))
  } catch (err) {
    ctx.postMessage({ id: req.id, type: 'error', message: err instanceof Error ? err.message : String(err) })
  }
}

ctx.onmessage = (e) => {
  // Only the page that spawned this worker may drive it.
  const origin = e.origin
  if (origin !== '' && origin !== self.location.origin) return
  const req: unknown = e.data
  if (!isTtsRequest(req)) {
    const id = typeof (req as { id?: unknown } | null)?.id === 'number' ? (req as { id: number }).id : -1
    ctx.postMessage({ id, type: 'error', message: 'Malformed TTS request' })
    return
  }
  queue = queue.then(() => handle(req))
}
