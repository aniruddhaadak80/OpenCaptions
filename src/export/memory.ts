/**
 * Export memory budget. A browser tab gets a few GB at most, and a long or high-frame-rate export
 * can blow past that in three places: the decoded audio of the whole edit, the encoded file held
 * in memory until it is saved, and the frames queued between decoder, canvas and encoder. These
 * pure estimates decide when to stream the file to disk, when to mix long audio down to mono,
 * and when to warn before starting (4K sources at 60 fps, or an estimate over the budget).
 */
import { audioBitrate, videoBitrate } from './presets'

export interface ExportShape {
  /** Output frame size. */
  width: number
  height: number
  fps: number
  /** Length of the edited output, seconds. */
  durationSec: number
  /** Length of the source, seconds (its audio is decoded whole). */
  sourceDurationSec: number
  /** Source frame size (what the decoder produces). */
  sourceWidth: number
  sourceHeight: number
  quality?: number
  /** 0 = no audio track. */
  audioChannels: number
  audioRate?: number
}

export interface MemoryEstimate {
  /** Decoded + processed PCM of the voice chain (source and edit), bytes. */
  audio: number
  /** Frames in flight: decoder queue, compose canvas, encoder queue. */
  frames: number
  /** The encoded file when it is held in memory (0 when streamed to disk). */
  output: number
  /** Expected encoded file size, bytes. */
  fileSize: number
  total: number
}

const MB = 1024 * 1024
const GB = 1024 * MB
/** The page, React, fonts, decoder and encoder instances. */
const BASELINE = 350 * MB
/** Copies of the audio alive at once in the voice chain (source, denoised/censored, spliced edit). */
const AUDIO_COPIES = 3
/** Decoded frames the WebCodecs decoder may hold ahead, plus the encoder's queue. */
const FRAMES_IN_FLIGHT = 12

export function estimateFileSize(s: ExportShape): number {
  const v = videoBitrate(s.width, s.height, s.fps, s.quality)
  const a = s.audioChannels ? audioBitrate(s.quality) : 0
  return Math.round(((v + a) * s.durationSec) / 8)
}

export function estimateExportMemory(s: ExportShape, opts: { streamed: boolean }): MemoryEstimate {
  const rate = s.audioRate ?? 48000
  const audio = s.audioChannels ? Math.round(4 * rate * s.audioChannels * (s.sourceDurationSec + (AUDIO_COPIES - 1) * s.durationSec)) : 0
  // Decoder output is YUV 4:2:0 (1.5 B/px); compose canvas and encoder input are RGBA (4 B/px).
  const frames = Math.round(FRAMES_IN_FLIGHT * s.sourceWidth * s.sourceHeight * 1.5 + 3 * s.width * s.height * 4)
  const fileSize = estimateFileSize(s)
  // In memory the muxer's buffer and the final Blob briefly coexist.
  const output = opts.streamed ? 0 : fileSize * 2
  return { audio, frames, output, fileSize, total: BASELINE + audio + frames + output }
}

/**
 * Bytes this export may use. `deviceMemory` is the browser's coarse RAM figure in GB (Chrome caps
 * it at 8); half of it, at most 4 GB (a tab's practical ceiling), with 2 GB when unknown.
 */
export function memoryBudgetBytes(deviceMemory?: number): number {
  if (!deviceMemory || !Number.isFinite(deviceMemory) || deviceMemory <= 0) return 2 * GB
  return Math.min(4 * GB, Math.max(1 * GB, deviceMemory * GB * 0.5))
}

export function deviceBudget(): number {
  return memoryBudgetBytes((globalThis.navigator as (Navigator & { deviceMemory?: number }) | undefined)?.deviceMemory)
}

/** 4K-class source: at least 3840×2160 in either orientation. */
export function is4k(width: number, height: number): boolean {
  return Math.max(width, height) >= 3840 && Math.min(width, height) >= 2000
}

export type ExportWarning = '4k60' | 'memory'

export interface ExportPlanDecision {
  /** Stream the encoded file to disk (OPFS) instead of memory. */
  stream: boolean
  /** Mix the voice chain to mono to halve the audio memory. */
  monoAudio: boolean
  estimate: MemoryEstimate
  budget: number
  /** Reasons to ask before starting; empty when the export is comfortable. */
  warnings: ExportWarning[]
}

/** Stream to disk once the file would pass this size, or the edit this long. */
const STREAM_FILE_BYTES = 192 * MB
const STREAM_MIN_SEC = 10 * 60

/**
 * Decide how to run an export within the budget: stream the output for long or large files,
 * drop to mono when the audio alone would take more than a third of the budget, and warn when
 * the source is 4K at 60 fps or the estimate is still over budget after both.
 */
export function planExportMemory(s: ExportShape, budget: number, opts: { canStream: boolean }): ExportPlanDecision {
  const fileSize = estimateFileSize(s)
  const stream = opts.canStream && (fileSize > STREAM_FILE_BYTES || s.durationSec > STREAM_MIN_SEC)
  let shape = s
  let monoAudio = false
  const stereo = estimateExportMemory(s, { streamed: stream })
  if (s.audioChannels > 1 && stereo.audio > budget / 3) {
    monoAudio = true
    shape = { ...s, audioChannels: 1 }
  }
  const estimate = monoAudio ? estimateExportMemory(shape, { streamed: stream }) : stereo
  const warnings: ExportWarning[] = []
  if (s.fps >= 50 && is4k(s.sourceWidth, s.sourceHeight)) warnings.push('4k60')
  if (estimate.total > budget) warnings.push('memory')
  return { stream, monoAudio, estimate, budget, warnings }
}

export function formatBytesShort(n: number): string {
  return n >= GB ? `${(n / GB).toFixed(1)} GB` : `${Math.round(n / MB)} MB`
}
