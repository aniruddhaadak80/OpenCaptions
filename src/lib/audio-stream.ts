/**
 * Streaming audio decode for long / large files. `decodeAudioData` needs the whole file in one
 * ArrayBuffer and returns every channel at full rate, which is several GB for an hour of 4K
 * footage. Here Mediabunny reads only the audio packets from the Blob (random access, nothing
 * else is loaded), WebCodecs decodes them one by one, and each packet is mixed and resampled
 * straight into a preallocated output, so the peak is the output itself.
 */
import { ALL_FORMATS, AudioSampleSink, BlobSource, Input } from 'mediabunny'

/** Files larger than this decode in a stream (smaller ones keep the browser's own decoder). */
export const STREAM_DECODE_BYTES = 96 * 1024 * 1024

export interface StreamDecodeOptions {
  sampleRate: number
  /** 1 = mono mix, 2 = stereo (mono sources are duplicated). */
  channels: 1 | 2
  onProgress?: (p: number) => void
  signal?: AbortSignal
}

/**
 * Accumulates decoded packets into fixed-rate planar output. Each packet is placed by its own
 * timestamp (gaps stay silent, overlaps overwrite) and linearly resampled; pure, so it is unit
 * tested without WebCodecs.
 */
export class PcmAccumulator {
  readonly out: Float32Array[]
  private written = 0

  constructor(
    readonly sampleRate: number,
    readonly channels: 1 | 2,
    durationSec: number,
  ) {
    const n = Math.max(1, Math.ceil(durationSec * sampleRate))
    this.out = Array.from({ length: channels }, () => new Float32Array(n))
  }

  /** `planes`: one Float32Array per source channel, all `frames` long, starting at `timestamp` s. */
  add(planes: readonly Float32Array[], inRate: number, timestamp: number): void {
    const frames = planes[0]?.length ?? 0
    if (!frames) return
    const len = this.out[0].length
    const k0 = Math.max(0, Math.ceil(timestamp * this.sampleRate - 1e-6))
    const k1 = Math.min(len, Math.ceil((timestamp + frames / inRate) * this.sampleRate - 1e-6))
    const ratio = inRate / this.sampleRate
    const srcCh = planes.length
    for (let k = k0; k < k1; k++) {
      const x = (k / this.sampleRate - timestamp) * inRate
      const i0 = Math.min(frames - 1, Math.max(0, Math.floor(x)))
      const i1 = Math.min(frames - 1, i0 + 1)
      const f = ratio === 1 ? 0 : Math.min(1, Math.max(0, x - i0))
      if (this.channels === 1) {
        let s = 0
        for (let c = 0; c < srcCh; c++) s += planes[c][i0] * (1 - f) + planes[c][i1] * f
        this.out[0][k] = s / srcCh
      } else {
        for (let c = 0; c < 2; c++) {
          const p = planes[Math.min(c, srcCh - 1)]
          this.out[c][k] = p[i0] * (1 - f) + p[i1] * f
        }
      }
    }
    this.written = Math.max(this.written, k1)
  }

  /** Output trimmed to what was actually decoded. */
  result(): Float32Array[] {
    return this.out.map((ch) => (this.written < ch.length ? ch.subarray(0, this.written) : ch))
  }
}

/** Decode a file's primary audio track in a stream. Resolves null when this browser cannot (no WebCodecs / codec). */
export async function decodeAudioStream(blob: Blob, opts: StreamDecodeOptions): Promise<{ channels: Float32Array[]; sampleRate: number } | null> {
  if (typeof AudioDecoder === 'undefined') return null
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS })
  try {
    const track = await input.getPrimaryAudioTrack()
    if (!track || !(await track.canDecode())) return null
    const duration = await track.computeDuration()
    if (!(duration > 0)) return null
    const acc = new PcmAccumulator(opts.sampleRate, opts.channels, duration)
    const sink = new AudioSampleSink(track)
    let planes: Float32Array[] = []
    for await (const sample of sink.samples()) {
      try {
        if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
        const n = sample.numberOfFrames
        if (planes.length !== sample.numberOfChannels || planes[0].length < n) {
          planes = Array.from({ length: sample.numberOfChannels }, () => new Float32Array(n))
        }
        const view = planes.map((p) => p.subarray(0, n))
        view.forEach((p, c) => sample.copyTo(p, { planeIndex: c, format: 'f32-planar' }))
        acc.add(view, sample.sampleRate, sample.timestamp)
        opts.onProgress?.(Math.min(1, (sample.timestamp + n / sample.sampleRate) / duration))
      } finally {
        sample.close()
      }
    }
    return { channels: acc.result(), sampleRate: opts.sampleRate }
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e
    return null
  } finally {
    input.dispose()
  }
}
