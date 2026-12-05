/**
 * Second-camera frames for the export render loop: decoded sequentially with WebCodecs (or a
 * seekable <video> on the main thread), only for frames whose shot is on camera B.
 */
import { createDecodedReader, createElementReader, type ClipReader } from '../broll/export-frames'
import type { CamFrame } from '../export/render-plan'
import { shotIndexAt, type MulticamPlan } from './shots'

export interface ExportCam {
  /** Decode the camera-B frame for main source time `t` when the shot there uses camera B. */
  prepare(t: number): Promise<void>
  /** The prepared frame (null when the shot at the last prepared time is on the main camera). */
  frame(): CamFrame | null
  dispose(): void
}

export async function createExportCam(plan: MulticamPlan | undefined, assets: Record<string, Blob> | undefined): Promise<ExportCam | null> {
  const cam = plan?.camB
  const blob = cam && assets?.[cam.assetId]
  if (!plan || !cam || !blob) return null
  let reader: ClipReader | null = await createDecodedReader(blob, false)
  if (!reader && typeof document !== 'undefined') reader = await createElementReader(blob, false).catch(() => null)
  if (!reader) return null
  let active = false
  return {
    async prepare(t) {
      const shot = plan.shots[shotIndexAt(plan.shots, t)]
      active = shot?.cam === 1
      if (active) await reader!.seek(t + cam.offset)
    },
    frame() {
      if (!active) return null
      const f = reader!.current()
      return f ? { image: f.image, width: f.width, height: f.height } : null
    },
    dispose: () => reader?.dispose(),
  }
}
