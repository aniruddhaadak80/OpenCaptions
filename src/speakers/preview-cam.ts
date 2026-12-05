/**
 * Second camera in the live preview: a hidden, muted <video> kept in step with the playhead
 * (camera-B time = source time + offset). It only plays while a camera-B shot is on screen or
 * about to be.
 */
import { createObjectUrl, setMediaSource } from '../lib/object-url'
import type { CamFrame } from '../export/render-plan'
import { shotIndexAt, type MulticamPlan } from './shots'

export class PreviewCam {
  private el: HTMLVideoElement | null = null
  private url: string | null = null
  private id: string | null = null
  constructor(private blobFor: (id: string) => Blob | undefined) {}

  /** Keep the camera in sync for time `t`; returns its frame when the shot at `t` is on camera B. */
  sync(plan: MulticamPlan | undefined, t: number, playing: boolean): CamFrame | null {
    const cam = plan?.camB
    if (!plan || !cam) {
      this.el?.pause()
      return null
    }
    const v = this.video(cam.assetId)
    if (!v) return null
    const i = shotIndexAt(plan.shots, t)
    const onB = plan.shots[i]?.cam === 1
    const soon = plan.shots[i + 1]?.cam === 1 && plan.shots[i + 1].start - t < 1
    const target = Math.max(0, Math.min(t + cam.offset, (v.duration || cam.duration) - 0.01))
    if (playing && (onB || soon)) {
      if (v.paused) void v.play().catch(() => undefined)
      if (Math.abs(v.currentTime - target) > 0.25) v.currentTime = target
    } else {
      if (!v.paused) v.pause()
      if (Math.abs(v.currentTime - target) > 0.02 && !v.seeking) v.currentTime = target
    }
    return onB && v.readyState >= 2 ? { image: v, width: v.videoWidth, height: v.videoHeight } : null
  }

  private video(id: string): HTMLVideoElement | null {
    if (this.id === id && this.el) return this.el
    this.dispose()
    const blob = this.blobFor(id)
    if (!blob) return null
    const el = document.createElement('video')
    el.muted = true
    el.playsInline = true
    el.preload = 'auto'
    const url = createObjectUrl(blob)
    setMediaSource(el, url)
    this.el = el
    this.url = url
    this.id = id
    return el
  }

  dispose(): void {
    if (this.el) {
      this.el.pause()
      this.el.removeAttribute('src')
      this.el.load()
    }
    if (this.url) URL.revokeObjectURL(this.url)
    this.el = null
    this.url = null
    this.id = null
  }
}
