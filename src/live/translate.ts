/**
 * On-the-fly translation line for live captions. Committed words are cut into sentences (at
 * sentence punctuation, a pause, or a length cap) and each finished sentence is translated
 * on-device by the AI worker (Opus-MT, or NLLB for pairs Opus does not cover). Only the newest
 * sentence is shown, like a second subtitle line.
 */
import { translateTexts } from '../ai/client'
import { pickTranslationModel, type TranslationModel } from '../ai/translate'
import { joinWords } from '../engine/regroup'
import type { ProgressCallback, Word } from '../engine/types'

const SENTENCE_END = /[.!?।॥…。！？]["'”’)]*$/u

export interface SentenceCut {
  sentences: { text: string; start: number; end: number }[]
  /** Index of the first word not yet in a sentence. */
  next: number
}

/**
 * Finished sentences in `words` from index `from`. `nowSec` is the stream time: a sentence
 * without punctuation is closed after `pauseSec` of silence or at `maxWords`.
 */
export function cutSentences(
  words: readonly Word[],
  from: number,
  nowSec: number,
  language = '',
  opts: { pauseSec?: number; maxWords?: number } = {},
): SentenceCut {
  const pause = opts.pauseSec ?? 0.9
  const maxWords = opts.maxWords ?? 14
  const sentences: SentenceCut['sentences'] = []
  let start = from
  for (let i = from; i < words.length; i++) {
    const w = words[i]
    const next = words[i + 1]
    const gap = next ? next.start - w.end : nowSec - w.end
    const ends = SENTENCE_END.test(w.text.trim()) || gap >= pause || i - start + 1 >= maxWords
    if (ends) {
      const part = words.slice(start, i + 1)
      sentences.push({ text: joinWords(part, language), start: part[0].start, end: w.end })
      start = i + 1
    }
  }
  return { sentences, next: start }
}

export type Translate = (model: TranslationModel, texts: string[], onProgress?: ProgressCallback) => Promise<string[]>

/** Queue of sentences to translate, one at a time, newest result wins. */
export class LiveTranslator {
  private next = 0
  private queue: string[] = []
  private running = false
  private model: TranslationModel | null = null
  latest: string | null = null

  constructor(
    readonly target: string,
    private readonly onUpdate: (text: string) => void,
    private readonly onError: (e: Error) => void,
    private readonly onProgress?: ProgressCallback,
    private readonly translate: Translate = translateTexts,
  ) {}

  /** Model for a source language, or null when the pair is not supported (or source = target). */
  static modelFor(source: string, target: string): TranslationModel | null {
    if (!source || source === target) return null
    return pickTranslationModel(source, target)
  }

  /** Feed the full committed transcript; translates any newly finished sentences. */
  feed(committed: readonly Word[], nowSec: number, source: string): void {
    if (!this.model) this.model = LiveTranslator.modelFor(source, this.target)
    if (!this.model) return
    const cut = cutSentences(committed, this.next, nowSec, source)
    this.next = cut.next
    for (const s of cut.sentences) if (s.text.trim()) this.queue.push(s.text)
    // Behind by more than two sentences: skip to the newest so the line stays current.
    if (this.queue.length > 2) this.queue.splice(0, this.queue.length - 2)
    void this.pump()
  }

  private async pump(): Promise<void> {
    if (this.running || !this.model) return
    this.running = true
    try {
      while (this.queue.length) {
        const text = this.queue.shift()!
        const [out] = await this.translate(this.model, [text], this.onProgress)
        if (out?.trim()) {
          this.latest = out.trim()
          this.onUpdate(this.latest)
        }
      }
    } catch (e) {
      this.queue = []
      this.onError(e instanceof Error ? e : new Error(String(e)))
    } finally {
      this.running = false
    }
  }
}
