/**
 * Wide-shot analysis for multicam (main thread): sample the video, find every face with the
 * self-hosted MediaPipe detector (the one auto-reframe uses), and measure mouth-area motion for
 * each face between two frames 120 ms apart.
 */
import { createObjectUrl, setMediaSource } from '../lib/object-url'
import { detectFaces, loadFaceDetector } from '../reframe/detector'
import { clusterSeats, seatOf, type SeatSample } from './seats'
import type { FaceSeat } from './types'

export interface SeatAnalysis {
  seats: FaceSeat[]
  /** Sample times (source seconds). */
  times: number[]
  /** motion[k][i]: mouth-area motion of seat k at sample i (0 when the face is not seen). */
  motion: number[][]
}

function seek(v: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = () => {
      v.removeEventListener('seeked', done)
      v.removeEventListener('error', fail)
      resolve()
    }
    const fail = () => {
      v.removeEventListener('seeked', done)
      v.removeEventListener('error', fail)
      reject(new Error('Video could not be read for face analysis'))
    }
    v.addEventListener('seeked', done)
    v.addEventListener('error', fail)
    v.currentTime = t
  })
}

/** Mean absolute luma difference in the lower half of a face box (the mouth area). */
function mouthMotion(a: Uint8ClampedArray, b: Uint8ClampedArray, w: number, h: number, f: { x: number; y: number; size: number }): number {
  const bh = f.size * h
  const bw = bh * 0.8
  const x0 = Math.max(0, Math.floor(f.x * w - bw / 2))
  const x1 = Math.min(w, Math.ceil(f.x * w + bw / 2))
  const y0 = Math.max(0, Math.floor(f.y * h))
  const y1 = Math.min(h, Math.ceil(f.y * h + bh / 2))
  let s = 0
  let n = 0
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const i = (y * w + x) * 4
      const la = a[i] * 0.299 + a[i + 1] * 0.587 + a[i + 2] * 0.114
      const lb = b[i] * 0.299 + b[i + 1] * 0.587 + b[i + 2] * 0.114
      s += Math.abs(la - lb)
      n++
    }
  return n ? s / n : 0
}

export async function analyzeSeats(media: Blob, duration: number, opts: { maxSamples?: number; onProgress?: (p: number) => void; signal?: AbortSignal } = {}): Promise<SeatAnalysis> {
  const det = await loadFaceDetector()
  const url = createObjectUrl(media)
  const v = document.createElement('video')
  v.muted = true
  v.playsInline = true
  v.preload = 'auto'
  try {
    setMediaSource(v, url)
    await new Promise<void>((resolve, reject) => {
      if (v.readyState >= 1) return resolve()
      v.addEventListener('loadedmetadata', () => resolve(), { once: true })
      v.addEventListener('error', () => reject(new Error('Video could not be read for face analysis')), { once: true })
    })
    const vw = v.videoWidth
    const vh = v.videoHeight
    const scale = Math.min(1, 480 / Math.max(vw, vh))
    const w = Math.max(2, Math.round(vw * scale))
    const h = Math.max(2, Math.round(vh * scale))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) throw new Error('Canvas 2D unavailable')
    const total = Math.max(0.5, duration || v.duration || 0)
    const n = Math.max(4, Math.min(opts.maxSamples ?? 90, Math.ceil(total * 1.5)))
    const samples: (SeatSample & { motion: number[] })[] = []
    for (let i = 0; i < n; i++) {
      if (opts.signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
      const t = Math.min(total - 0.2, ((i + 0.5) / n) * total)
      await seek(v, Math.max(0, t))
      ctx.drawImage(v, 0, 0, w, h)
      const faces = detectFaces(det, canvas, w, h)
      const a = ctx.getImageData(0, 0, w, h).data
      await seek(v, Math.max(0, t) + 0.12)
      ctx.drawImage(v, 0, 0, w, h)
      const b = ctx.getImageData(0, 0, w, h).data
      samples.push({ t, faces, motion: faces.map((f) => mouthMotion(a, b, w, h, f)) })
      opts.onProgress?.((i + 1) / n)
    }
    const seats = clusterSeats(samples)
    const motion = seats.map(() => new Array<number>(samples.length).fill(0))
    samples.forEach((s, i) =>
      s.faces.forEach((f, j) => {
        const k = seatOf(seats, f)
        if (k >= 0) motion[k][i] = Math.max(motion[k][i], s.motion[j])
      }),
    )
    return { seats, times: samples.map((s) => s.t), motion }
  } finally {
    v.removeAttribute('src')
    v.load()
    URL.revokeObjectURL(url)
  }
}
