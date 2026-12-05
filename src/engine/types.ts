import type { ChunkPlanOptions } from './chunks'
import type { CheckpointStore } from './resume'

/** A single recognised word with timing in seconds (relative to the start of the media). */
export interface Word {
  id: string
  text: string
  start: number
  end: number
  confidence?: number
  isFiller?: boolean
  /** Speaker name (from diarization, a WebVTT voice tag or the user). */
  speaker?: string
}

export interface Transcript {
  /** ISO 639-1 style Whisper language code, e.g. "en", "hi", "bn". */
  language: string
  words: Word[]
  durationSec: number
}

/** A time range in seconds. */
export interface TimeRange {
  start: number
  end: number
}

/** One on-screen caption "page" (one or more lines shown together). */
export interface CaptionPage {
  id: string
  start: number
  end: number
  text: string
  /** Lines of words; `words` is the flattened list. */
  lines: Word[][]
  words: Word[]
}

/** Whisper checkpoint; `hinglish` is a whisper-base fine-tune that writes Hindi / Hindi-English speech in Roman letters. */
export type ModelSize = 'tiny' | 'base' | 'small' | 'hinglish'
export type Device = 'webgpu' | 'wasm'

export interface EngineProgress {
  /** e.g. "download", "load", "decode", "detect-language", "transcribe", "done" */
  stage: string
  /** 0..1 */
  progress: number
  /** Optional human-readable detail (file name, device in use, ...). */
  detail?: string
  /** Transcribe stage: chunks finished and total (long media is transcribed in overlapping chunks). */
  chunk?: number
  chunks?: number
  /** Transcribe stage: estimated seconds left, once a chunk has finished. */
  etaSec?: number
  /** Transcribe stage: chunks restored from an earlier interrupted run. */
  resumed?: number
}

export type ProgressCallback = (p: EngineProgress) => void

export interface LoadEngineOptions {
  model?: ModelSize
  device?: Device
  onProgress?: ProgressCallback
}

export interface TranscribeOptions {
  /** Whisper language code ("en", "hi", "bn", ...). Auto-detected when omitted. */
  language?: string
  onProgress?: ProgressCallback
  signal?: AbortSignal
  /** Language used for filler marking; defaults to the transcript language. */
  fillerLanguage?: string
  /**
   * Save progress after every chunk under this key and resume from it (see ./resume). The
   * checkpoint is cleared when the transcript is complete.
   */
  resume?: { key: string; store: CheckpointStore }
  /** Override the chunk plan (seconds); defaults suit Whisper's 30 s window. */
  chunking?: ChunkPlanOptions
}
