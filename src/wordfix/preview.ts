/**
 * Word fixes in the preview: inside a fix the video's own sound fades out (equal power, the
 * export's crossfade length) and the stored patch plays from the matching offset, so what you
 * hear matches the exported mix.
 */
import { crossfadeSec, type WordFix } from './types'
import { equalPower, patchAudio, patchWeight } from './splice'

export class WordFixPreview {
  fixes: readonly WordFix[] = []
  private ctx: AudioContext | null = null
  private buffers = new Map<string, AudioBuffer>()
  private playing: { id: string; node: AudioBufferSourceNode } | null = null
  private ducked: HTMLVideoElement | null = null
  private volume = 1

  /** The fix playing at `time`, if any. */
  at(time: number): WordFix | null {
    return this.fixes.find((f) => time >= f.start && time < f.end) ?? null
  }

  tick(time: number, video: HTMLVideoElement | null, playing: boolean): void {
    const fix = playing ? this.at(time) : null
    if (!fix || !video) {
      this.stop()
      this.restore()
      return
    }
    if (this.ducked !== video) {
      this.restore()
      this.ducked = video
      this.volume = video.volume
    }
    const n = fix.end - fix.start
    const xf = Math.min(crossfadeSec(), n / 4)
    const [gOrig] = equalPower(patchWeight(time - fix.start, n, xf))
    video.volume = Math.max(0, Math.min(1, this.volume * gOrig))
    if (this.playing?.id !== fix.id && !video.muted) this.start(fix, time - fix.start)
  }

  private buffer(fix: WordFix, ctx: AudioContext): AudioBuffer | null {
    const hit = this.buffers.get(fix.id)
    if (hit) return hit
    const data = patchAudio(fix, fix.sampleRate)
    if (!data?.length) return null
    const buf = ctx.createBuffer(1, data.length, fix.sampleRate)
    buf.copyToChannel(new Float32Array(data), 0)
    this.buffers.set(fix.id, buf)
    if (this.buffers.size > 32) this.buffers.delete(this.buffers.keys().next().value as string)
    return buf
  }

  private start(fix: WordFix, offset: number): void {
    this.stop()
    try {
      this.ctx ??= new AudioContext()
      void this.ctx.resume().catch(() => undefined)
      const buf = this.buffer(fix, this.ctx)
      if (!buf) return
      const node = this.ctx.createBufferSource()
      node.buffer = buf
      const gain = this.ctx.createGain()
      // Equal-power fade-in / fade-out at the patch edges, mirroring the export's crossfade.
      const dur = buf.duration
      const xf = Math.min(crossfadeSec(), dur / 4)
      const from = Math.max(0, Math.min(offset, dur))
      const curve = new Float32Array(64)
      for (let i = 0; i < curve.length; i++) {
        const t = from + ((dur - from) * i) / (curve.length - 1)
        curve[i] = equalPower(patchWeight(t, dur, xf))[1]
      }
      const now = this.ctx.currentTime
      if (dur - from > 0.01) gain.gain.setValueCurveAtTime(curve, now, dur - from)
      node.connect(gain).connect(this.ctx.destination)
      node.start(now, from)
      this.playing = { id: fix.id, node }
    } catch {
      /* no Web Audio: the original stays faded inside the fix */
    }
  }

  private stop(): void {
    if (!this.playing) return
    try {
      this.playing.node.stop()
    } catch {
      /* already stopped */
    }
    this.playing.node.disconnect()
    this.playing = null
  }

  private restore(): void {
    if (this.ducked) {
      this.ducked.volume = this.volume
      this.ducked = null
    }
  }

  /** Forget cached audio for fixes that no longer exist. */
  prune(): void {
    const ids = new Set(this.fixes.map((f) => f.id))
    for (const id of [...this.buffers.keys()]) if (!ids.has(id)) this.buffers.delete(id)
  }

  dispose(): void {
    this.stop()
    this.restore()
    void this.ctx?.close().catch(() => undefined)
    this.ctx = null
    this.buffers.clear()
  }
}
