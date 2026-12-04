/**
 * Best-frame finder for the thumbnail generator: seeks a private <video> through the kept parts
 * of the edit, scores each frame (face size / centring via the self-hosted BlazeFace model, plus
 * sharpness, exposure and contrast) and returns the candidates best-first. Nothing is uploaded and
 * no model is downloaded from a third party; without a face model it falls back to image quality.
 */
import type { TimeRange } from '../engine/types'
import { createObjectUrl, setMediaSource } from '../lib/object-url'
import { detectFaces, loadFaceDetector } from '../reframe/detector'
import { frameMetrics, sampleTimes, scoreFrame, type FaceInfo, type FrameMetrics } from './thumbnail'

export interface FrameCandidate {
  time: number
  score: number
  metrics: FrameMetrics
  face: FaceInfo | null
  /** Small JPEG data URL for the picker. */
  preview: string
}

const SAMPLE_W = 320

function seek(video: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = () => {
      cleanup()
      resolve()
    }
    const fail = () => {
      cleanup()
      reject(new Error('Could not read the video frame'))
    }
    const timer = setTimeout(done, 4000)
    const cleanup = () => {
      clearTimeout(timer)
      video.removeEventListener('seeked', done)
      video.removeEventListener('error', fail)
    }
    video.addEventListener('seeked', done)
    video.addEventListener('error', fail)
    video.currentTime = t
  })
}

/** A private <video> on its own object URL for the user's media (revoked by `closeVideo`). */
async function openVideo(media: Blob): Promise<HTMLVideoElement> {
  const v = document.createElement('video')
  v.muted = true
  v.playsInline = true
  v.preload = 'auto'
  const url = createObjectUrl(media)
  v.dataset.url = url
  setMediaSource(v, url)
  if (v.readyState < 1)
    await new Promise<void>((resolve, reject) => {
      v.addEventListener('loadedmetadata', () => resolve(), { once: true })
      v.addEventListener('error', () => reject(new Error('Could not open the video')), { once: true })
    }).catch((err: unknown) => {
      closeVideo(v)
      throw err
    })
  return v
}

function closeVideo(v: HTMLVideoElement): void {
  const url = v.dataset.url
  v.removeAttribute('src')
  v.load()
  if (url) URL.revokeObjectURL(url)
}

/** Score `n` frames of the edit and return them best-first. */
export async function findBestFrames(
  media: Blob,
  duration: number,
  kept: readonly TimeRange[],
  opts: { n?: number; signal?: AbortSignal; onProgress?: (p: number) => void; faces?: boolean } = {},
): Promise<FrameCandidate[]> {
  const video = await openVideo(media)
  try {
    const times = sampleTimes(duration, kept, opts.n ?? 16)
    const vw = video.videoWidth || 640
    const vh = video.videoHeight || 360
    const canvas = document.createElement('canvas')
    canvas.width = SAMPLE_W
    canvas.height = Math.max(1, Math.round((SAMPLE_W * vh) / vw))
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) throw new Error('Canvas unavailable')
    let detector: Awaited<ReturnType<typeof loadFaceDetector>> | null = null
    if (opts.faces !== false) detector = await loadFaceDetector().catch(() => null)
    const raw: Omit<FrameCandidate, 'score'>[] = []
    for (let i = 0; i < times.length; i++) {
      if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      await seek(video, times[i])
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
      let face: FaceInfo | null = null
      if (detector) {
        try {
          const faces = detectFaces(detector, canvas, canvas.width, canvas.height)
          const big = faces.sort((a, b) => b.size - a.size)[0]
          if (big) face = { x: big.x, y: big.y, size: big.size, score: big.score, count: faces.length }
        } catch {
          detector = null
        }
      }
      raw.push({ time: times[i], metrics: frameMetrics(img.data, img.width, img.height), face, preview: canvas.toDataURL('image/jpeg', 0.72) })
      opts.onProgress?.((i + 1) / times.length)
    }
    const faceSeen = raw.some((r) => r.face)
    return raw.map((r) => ({ ...r, score: scoreFrame(r.metrics, r.face, faceSeen) })).sort((a, b) => b.score - a.score || a.time - b.time)
  } finally {
    closeVideo(video)
  }
}

/** One full-resolution frame as a canvas. */
export async function grabFrame(media: Blob, time: number): Promise<{ image: HTMLCanvasElement; width: number; height: number }> {
  const video = await openVideo(media)
  try {
    await seek(video, time)
    const width = video.videoWidth || 1280
    const height = video.videoHeight || 720
    const image = document.createElement('canvas')
    image.width = width
    image.height = height
    image.getContext('2d')?.drawImage(video, 0, 0, width, height)
    return { image, width, height }
  } finally {
    closeVideo(video)
  }
}
