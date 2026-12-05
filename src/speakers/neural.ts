/**
 * Neural diarization with permissively licensed models, via transformers.js (worker only: this
 * pulls in onnxruntime-web).
 *
 * - Segmentation: pyannote/segmentation-3.0 (MIT), ONNX export onnx-community/pyannote-segmentation-3.0.
 *   10 s windows, up to 3 local speakers per window (powerset output, ~17 ms frames).
 * - Speaker embeddings: WeSpeaker ResNet34-LM trained on VoxCeleb (CC-BY-4.0), ONNX export
 *   onnx-community/wespeaker-voxceleb-resnet34-LM. One 256-d embedding per local speaker per window.
 *
 * Embeddings are clustered with average-linkage AHC (or a fixed count), then the windows are
 * stitched back into one global timeline. Nothing is bundled: the weights download from the
 * Hugging Face Hub on first use (~33 MB) and are cached by the browser.
 */
import { AutoModel, AutoModelForAudioFrameClassification, AutoProcessor, env, Tensor } from '@huggingface/transformers'
import { clusterEmbeddings } from './cluster'
import { labelsToSegments } from './segments'
import { decodePowerset, soloFrames, stitchWindows, windowStarts, type LocalWindow } from './stitch'
import type { DiarizeOptions, DiarizeResult } from './quick'
import { EMBEDDING_MODEL, SEGMENTATION_MODEL } from './models'


env.allowLocalModels = false

const SR = 16000
const WIN = 10
/** Average-linkage cosine distance at which two WeSpeaker clusters are different people. */
export const NEURAL_THRESHOLD = 0.6

type Callable = (inputs: Record<string, unknown>) => Promise<Record<string, Tensor>>
interface Loaded {
  segProc: (audio: Float32Array) => Promise<Record<string, unknown>>
  seg: Callable
  embProc: (audio: Float32Array) => Promise<Record<string, unknown>>
  emb: Callable
}

let loading: Promise<Loaded> | null = null

function progressAdapter(onProgress?: DiarizeOptions['onProgress']) {
  return (info: { status: string; progress?: number }) => {
    if (info.status === 'progress_total') onProgress?.('download', (info.progress ?? 0) / 100)
    else if (info.status === 'ready') onProgress?.('load', 1)
  }
}

function load(onProgress?: DiarizeOptions['onProgress']): Promise<Loaded> {
  loading ??= (async () => {
    const cb = progressAdapter(onProgress) as never
    const [segProc, seg, embProc, emb] = await Promise.all([
      AutoProcessor.from_pretrained(SEGMENTATION_MODEL, { progress_callback: cb }),
      AutoModelForAudioFrameClassification.from_pretrained(SEGMENTATION_MODEL, { device: 'wasm', dtype: 'fp32', progress_callback: cb }),
      AutoProcessor.from_pretrained(EMBEDDING_MODEL, { progress_callback: cb }),
      AutoModel.from_pretrained(EMBEDDING_MODEL, { device: 'wasm', dtype: 'fp32', progress_callback: cb }),
    ])
    return {
      segProc: segProc as unknown as Loaded['segProc'],
      seg: seg as unknown as Callable,
      embProc: embProc as unknown as Loaded['embProc'],
      emb: emb as unknown as Callable,
    }
  })()
  loading.catch(() => (loading = null))
  return loading
}

/** First tensor of a model output (output names differ between exports). */
function firstTensor(out: Record<string, Tensor>): Tensor {
  const t = out.logits ?? out.embeddings ?? out.last_hidden_state ?? Object.values(out)[0]
  if (!t) throw new Error('Model returned no output')
  return t
}

export async function neuralDiarize(samples: Float32Array, opts: DiarizeOptions = {}): Promise<DiarizeResult> {
  const progress = opts.onProgress ?? (() => undefined)
  const m = await load(progress)
  const duration = samples.length / SR
  const step = duration > 20 * 60 ? WIN : WIN / 2
  const starts = windowStarts(duration, WIN, step)
  const windows: LocalWindow[] = []
  const embs: Float32Array[] = []
  const weights: number[] = []
  const owner: { w: number; k: number }[] = []
  let frameSec = 0
  for (let wi = 0; wi < starts.length; wi++) {
    const a = Math.round(starts[wi] * SR)
    const chunk = new Float32Array(WIN * SR)
    chunk.set(samples.subarray(a, Math.min(samples.length, a + WIN * SR)))
    const logits = firstTensor(await m.seg(await m.segProc(chunk)))
    const [, frames, classes] = logits.dims as number[]
    frameSec = (WIN * SR) / ((WIN * SR - 990) / 270) / SR
    const mask = decodePowerset(logits.data as Float32Array, frames, classes)
    windows.push({ start: starts[wi], mask })
    for (let k = 0; k < 3; k++) {
      const solo = soloFrames(mask, k)
      if (solo.length * frameSec < 0.6) continue
      // Concatenate this speaker's solo frames (up to 6 s) and embed them.
      const parts: Float32Array[] = []
      let len = 0
      for (const f of solo) {
        const s = Math.round(f * frameSec * SR)
        const e = Math.min(chunk.length, Math.round((f + 1) * frameSec * SR))
        if (e <= s) continue
        parts.push(chunk.subarray(s, e))
        len += e - s
        if (len >= 6 * SR) break
      }
      const audio = new Float32Array(len)
      let o = 0
      for (const p of parts) {
        audio.set(p, o)
        o += p.length
      }
      const out = firstTensor(await m.emb(await m.embProc(audio)))
      embs.push(Float32Array.from(out.data as Float32Array))
      weights.push(len / SR)
      owner.push({ w: wi, k })
    }
    progress('diarize', (wi + 1) / starts.length)
  }
  if (!embs.length) return { segments: [], speakers: 0 }
  const labels = clusterEmbeddings(embs, { threshold: NEURAL_THRESHOLD, numSpeakers: opts.numSpeakers || undefined, maxSpeakers: opts.maxSpeakers ?? 8, weights })
  const map = new Map<string, number>()
  owner.forEach((o, i) => map.set(`${o.w}:${o.k}`, labels[i]))
  const frameLabels = stitchWindows(windows, frameSec, duration, (w, k) => map.get(`${w}:${k}`) ?? -1)
  const segments = labelsToSegments(frameLabels, frameSec, { bridge: 0.25, minDur: 0.15 })
  return { segments, speakers: new Set(segments.map((s) => s.speaker)).size }
}
