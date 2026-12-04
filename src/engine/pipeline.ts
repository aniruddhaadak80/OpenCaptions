import { estimateEtaSec, mergeChunkWords, planChunks } from './chunks'
import { markFillers } from './fillers'
import { matchesPlan, type TranscriptCheckpoint } from './resume'
import { SAMPLE_RATE, tightenWordEnds } from './silence'
import type { Transcript, TranscribeOptions, Word } from './types'

/** What the orchestration needs from a Whisper backend (the worker client, or whisper.ts directly in Node). */
export interface WhisperRunner {
  detectLanguage(audio: Float32Array): Promise<{ language: string; probability: number }>
  transcribeWindow(audio: Float32Array, opts: { language: string; offsetSec: number }): Promise<Word[]>
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError')
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000

/**
 * 16 kHz mono samples -> Transcript. Long audio is split into overlapping ≤28 s chunks cut at
 * quiet points; each chunk's words are stitched onto the previous ones without duplicates
 * (./chunks). With `opts.resume` the merged words are saved after every chunk and an interrupted
 * run continues from the last finished chunk. Detects the language once (unless given), then
 * tightens word ends and marks fillers.
 */
export async function transcribeSamples(
  audio: Float32Array,
  runner: WhisperRunner,
  opts: TranscribeOptions = {},
): Promise<Transcript> {
  const report = opts.onProgress
  const durationSec = audio.length / SAMPLE_RATE
  const plan = planChunks(audio, opts.chunking)
  const total = plan.length

  const resume = opts.resume
  const saved = resume ? await resume.store.load(resume.key).catch(() => undefined) : undefined
  const restored = matchesPlan(saved, resume?.key ?? '', plan) ? saved : undefined

  let language = opts.language ?? restored?.language
  if (!language) {
    report?.({ stage: 'detect-language', progress: 0 })
    throwIfAborted(opts.signal)
    language = (await runner.detectLanguage(audio.subarray(0, Math.min(audio.length, 30 * SAMPLE_RATE)))).language
    report?.({ stage: 'detect-language', progress: 1, detail: language })
  }

  let words: Word[] = restored ? restored.words : []
  const first = restored ? restored.done : 0
  // Time-left estimate from this run's own speed (a resumed run may be on another device / model).
  const runStart = now()
  let runMediaSec = 0
  const priorElapsed = restored?.elapsedSec ?? 0
  const progressOf = (done: number) => ({
    stage: 'transcribe',
    progress: done / total,
    chunk: done,
    chunks: total,
    ...(restored ? { resumed: first } : {}),
    etaSec: estimateEtaSec(runMediaSec, now() - runStart, Math.max(0, durationSec - (done > 0 ? plan[done - 1].end : 0))),
  })
  report?.(progressOf(first))

  for (let i = first; i < total; i++) {
    throwIfAborted(opts.signal)
    const c = plan[i]
    // slice() copies, so the chunk can be transferred to a worker without detaching `audio`.
    const samples = audio.slice(Math.floor(c.start * SAMPLE_RATE), Math.floor(c.end * SAMPLE_RATE))
    const got = await runner.transcribeWindow(samples, { language, offsetSec: c.start })
    throwIfAborted(opts.signal)
    words = i === 0 || !words.length ? got.slice() : mergeChunkWords(words, got, c.start, plan[i - 1].end)
    runMediaSec += c.end - (i > first ? plan[i - 1].end : c.start)
    if (resume && i + 1 < total) {
      const cp: TranscriptCheckpoint = {
        v: 1,
        key: resume.key,
        language,
        plan,
        done: i + 1,
        words,
        elapsedSec: priorElapsed + (now() - runStart),
        updatedAt: Date.now(),
      }
      // A failed save only costs resumability, never the transcription itself.
      await resume.store.save(cp).catch(() => undefined)
    }
    report?.(progressOf(i + 1))
  }

  const ided = words.map((w, i) => ({ ...w, id: `w${i}` }))
  const tightened = tightenWordEnds(ided, audio)
  if (resume) await resume.store.clear(resume.key).catch(() => undefined)
  return {
    language,
    durationSec: Math.round(durationSec * 1000) / 1000,
    words: markFillers(tightened, opts.fillerLanguage ?? language),
  }
}
