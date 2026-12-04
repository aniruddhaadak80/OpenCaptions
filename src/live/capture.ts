/**
 * Audio input for live captions: the microphone, a browser tab / screen with its audio
 * (getDisplayMedia), or a synthetic demo signal that needs no permission. Audio stays in this
 * tab: blocks go from an AudioWorklet to the page, then to the Whisper worker.
 */
import { LIVE_RATE } from './audio'

export type LiveSource = 'mic' | 'tab' | 'demo'

export interface Capture {
  readonly sampleRate: number
  /** Device or tab label for the status line ('' when the browser does not say). */
  readonly label: string
  stop(): void
}

export type ChunkHandler = (samples: Float32Array, sampleRate: number) => void

/** Thrown when a shared tab or screen carries no audio track. */
export class NoAudioTrackError extends Error {
  constructor() {
    super('The shared tab or screen has no audio')
    this.name = 'NoAudioTrackError'
  }
}

export type CaptureFactory = (source: LiveSource, onChunk: ChunkHandler, onEnded: () => void) => Promise<Capture>

export function captureSupported(source: LiveSource): boolean {
  if (source === 'demo') return true
  if (typeof navigator === 'undefined' || !navigator.mediaDevices) return false
  if (typeof AudioWorkletNode === 'undefined') return false
  return source === 'mic' ? typeof navigator.mediaDevices.getUserMedia === 'function' : typeof navigator.mediaDevices.getDisplayMedia === 'function'
}

/**
 * Demo signal at 16 kHz: 2.4 s of speech-level noise, 0.9 s of silence, repeating, delivered in
 * 100 ms blocks on a timer (so it behaves like a real stream).
 */
export function demoSignal(onChunk: ChunkHandler, blockMs = 100): Capture {
  const block = Math.round((LIVE_RATE * blockMs) / 1000)
  let t = 0
  let seed = 12345
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed / 0x7fffffff - 0.5
  }
  const timer = setInterval(() => {
    const x = new Float32Array(block)
    for (let i = 0; i < block; i++, t++) {
      const sec = t / LIVE_RATE
      const voiced = sec % 3.3 < 2.4
      x[i] = voiced ? rand() * 0.2 * (0.6 + 0.4 * Math.sin(sec * 9)) : 0
    }
    onChunk(x, LIVE_RATE)
  }, blockMs)
  return {
    sampleRate: LIVE_RATE,
    label: 'demo',
    stop() {
      clearInterval(timer)
    },
  }
}

async function openStream(source: 'mic' | 'tab'): Promise<MediaStream> {
  if (source === 'mic') {
    return navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    })
  }
  // Chrome only shares tab audio together with video; the video track is stopped right away.
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: true,
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    // Non-standard hints (Chrome): offer "share tab audio" and system audio.
    ...({ systemAudio: 'include', selfBrowserSurface: 'exclude' } as Record<string, string>),
  } as DisplayMediaStreamOptions)
  for (const v of stream.getVideoTracks()) v.stop()
  if (!stream.getAudioTracks().length) {
    for (const t of stream.getTracks()) t.stop()
    throw new NoAudioTrackError()
  }
  return stream
}

/** Start capturing. `onEnded` fires when the user stops sharing or unplugs the device. */
export const startCapture: CaptureFactory = async (source, onChunk, onEnded) => {
  if (source === 'demo') return demoSignal(onChunk)
  const stream = await openStream(source)
  const track = stream.getAudioTracks()[0]
  let ctx: AudioContext | null = null
  try {
    ctx = new AudioContext({ latencyHint: 'interactive' })
    await ctx.audioWorklet.addModule(`${import.meta.env.BASE_URL}live-capture-worklet.js`)
    const input = ctx.createMediaStreamSource(stream)
    const node = new AudioWorkletNode(ctx, 'oc-live-capture', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 2, channelCountMode: 'explicit' })
    const rate = ctx.sampleRate
    node.port.onmessage = (e: MessageEvent<unknown>) => {
      if (e.data instanceof Float32Array) onChunk(e.data, rate)
    }
    // Pulled through a muted gain so the graph runs without playing the input back.
    const mute = ctx.createGain()
    mute.gain.value = 0
    input.connect(node).connect(mute).connect(ctx.destination)
    if (ctx.state === 'suspended') await ctx.resume()
    let stopped = false
    const stop = () => {
      if (stopped) return
      stopped = true
      node.port.onmessage = null
      for (const t of stream.getTracks()) t.stop()
      void ctx?.close().catch(() => undefined)
    }
    track.addEventListener('ended', () => {
      stop()
      onEnded()
    })
    return { sampleRate: rate, label: track.label, stop }
  } catch (e) {
    for (const t of stream.getTracks()) t.stop()
    void ctx?.close().catch(() => undefined)
    throw e
  }
}
