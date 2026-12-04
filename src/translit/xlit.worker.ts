/**
 * IndicXlit worker: downloads the ~13 MB int8 ONNX pair once (Cache API), then
 * transliterates batches of Bengali / Devanagari words to Roman script off the main thread.
 */
import * as ort from 'onnxruntime-web/webgpu'
// Same self-hosted ONNX Runtime build as the Whisper and AI workers (cached once, works offline).
import ortWasmMjs from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url'
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import { isIdRequest, isRecord } from '../lib/worker-message'
import { decodeWord, parseVocab, polishModelOutput, XLIT_FILES, xlitUrl, type XlitRunner, type XlitVocab } from './xlit-core'
import { isXlitWords, type XlitRequest, type XlitResponse } from './xlit-protocol'

const ctx = self as unknown as {
  postMessage(msg: XlitResponse): void
  onmessage: ((e: MessageEvent<unknown>) => void) | null
}

ort.env.wasm.wasmPaths = { mjs: ortWasmMjs, wasm: ortWasm }
ort.env.wasm.numThreads = 1

const CACHE = 'opencaptions-xlit-v1'

interface Model {
  vocab: XlitVocab
  runner: XlitRunner
}
let model: Promise<Model> | null = null
let queue: Promise<unknown> = Promise.resolve()

async function fetchCached(url: string, onBytes: (n: number) => void): Promise<ArrayBuffer> {
  const cache = typeof caches !== 'undefined' ? await caches.open(CACHE).catch(() => null) : null
  const hit = await cache?.match(url)
  if (hit) {
    const buf = await hit.arrayBuffer()
    onBytes(buf.byteLength)
    return buf
  }
  const res = await fetch(url, { credentials: 'omit' })
  if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}) for ${url.split('/').pop()}`)
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    total += value.byteLength
    onBytes(total)
  }
  const out = new Uint8Array(total)
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.byteLength
  }
  await cache?.put(url, new Response(out.slice().buffer, { headers: { 'content-type': 'application/octet-stream' } })).catch(() => undefined)
  return out.buffer
}

const EXPECTED = { encoder: 6_842_820, decoder: 6_107_507, vocab: 5_243 }

function load(id: number): Promise<Model> {
  if (model) return model
  model = (async () => {
    const got = { encoder: 0, decoder: 0, vocab: 0 }
    const total = EXPECTED.encoder + EXPECTED.decoder + EXPECTED.vocab
    const report = () =>
      ctx.postMessage({ id, type: 'progress', progress: { stage: 'download', progress: Math.min(1, (got.encoder + got.decoder + got.vocab) / total) } })
    const [encBuf, decBuf, vocabBuf] = await Promise.all(
      (['encoder', 'decoder', 'vocab'] as const).map((k) =>
        fetchCached(xlitUrl(XLIT_FILES[k]), (n) => {
          got[k] = n
          report()
        }),
      ),
    )
    ctx.postMessage({ id, type: 'progress', progress: { stage: 'load', progress: 0 } })
    const opts: ort.InferenceSession.SessionOptions = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }
    const enc = await ort.InferenceSession.create(new Uint8Array(encBuf), opts)
    const dec = await ort.InferenceSession.create(new Uint8Array(decBuf), opts)
    const vocab = parseVocab(new TextDecoder().decode(vocabBuf))
    const runner: XlitRunner = {
      async encode(ids) {
        const out = await enc.run({ src: new ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length]) })
        return out
      },
      emptyCache: () => ({
        k: new ort.Tensor('float32', new Float32Array(0), [6, 1, 4, 0, 64]),
        v: new ort.Tensor('float32', new Float32Array(0), [6, 1, 4, 0, 64]),
      }),
      async step(token, pos, cache, encOut) {
        const c = cache as { k: ort.Tensor; v: ort.Tensor }
        const e = encOut as Record<string, ort.Tensor>
        const r = await dec.run({
          token: new ort.Tensor('int64', BigInt64Array.from([BigInt(token)]), [1, 1]),
          pos: new ort.Tensor('int64', BigInt64Array.from([BigInt(pos)]), [1]),
          self_k: c.k,
          self_v: c.v,
          cross_k: e.cross_k,
          cross_v: e.cross_v,
        })
        return { logp: r.logp.data as Float32Array, cache: { k: r.new_k, v: r.new_v } }
      },
    }
    ctx.postMessage({ id, type: 'progress', progress: { stage: 'load', progress: 1 } })
    return { vocab, runner }
  })()
  model.catch(() => {
    model = null
  })
  return model
}

async function handle(req: XlitRequest): Promise<void> {
  try {
    const m = await load(req.id)
    if (req.type === 'load') {
      ctx.postMessage({ id: req.id, type: 'ok', result: [] })
      return
    }
    const out: string[] = []
    for (let i = 0; i < req.words.length; i++) {
      const { word, lang } = req.words[i]
      out.push(polishModelOutput(await decodeWord(word, lang, m.vocab, m.runner), lang))
      if (i % 8 === 7 || i === req.words.length - 1)
        ctx.postMessage({ id: req.id, type: 'progress', progress: { stage: 'transliterate', progress: (i + 1) / req.words.length } })
    }
    ctx.postMessage({ id: req.id, type: 'ok', result: out })
  } catch (err) {
    ctx.postMessage({ id: req.id, type: 'error', message: err instanceof Error ? err.message : String(err) })
  }
}

function isXlitRequest(v: unknown): v is XlitRequest {
  if (!isIdRequest(v, ['load', 'xlit'] as const)) return false
  if (v.type === 'load') return true
  return isRecord(v) && isXlitWords(v.words)
}

ctx.onmessage = (e) => {
  // Only the page that spawned this worker may drive it.
  const origin = e.origin
  if (origin !== '' && origin !== self.location.origin) return
  const req: unknown = e.data
  if (!isXlitRequest(req)) {
    const id = typeof (req as { id?: unknown } | null)?.id === 'number' ? (req as { id: number }).id : -1
    ctx.postMessage({ id, type: 'error', message: 'Malformed transliteration request' })
    return
  }
  queue = queue.then(() => handle(req))
}
