/**
 * Translation for dubbing: Chrome's built-in Translator API when the browser has the language
 * pair (desktop Chrome 138+, on-device, nothing to download from us), otherwise the existing
 * transformers.js translator (Opus-MT / NLLB in the AI worker).
 */
import type { ProgressCallback } from '../engine/types'
import { translateTexts } from '../ai/client'
import { pickTranslationModel } from '../ai/translate'

type Availability = 'unavailable' | 'downloadable' | 'downloading' | 'available'
interface ChromeTranslator {
  translate(text: string): Promise<string>
  destroy?: () => void
}
interface TranslatorStatic {
  availability(o: { sourceLanguage: string; targetLanguage: string }): Promise<Availability>
  create(o: {
    sourceLanguage: string
    targetLanguage: string
    monitor?: (m: EventTarget) => void
    signal?: AbortSignal
  }): Promise<ChromeTranslator>
}

function chromeTranslator(): TranslatorStatic | null {
  const T = (globalThis as { Translator?: unknown }).Translator
  if (!T || (typeof T !== 'function' && typeof T !== 'object')) return null
  const t = T as Partial<TranslatorStatic>
  return typeof t.availability === 'function' && typeof t.create === 'function' ? (t as TranslatorStatic) : null
}

const base = (l: string) => l.split('-')[0].toLowerCase()

/** Which translator would handle src → tgt: 'chrome', 'model' (download size in MB), or null. */
export async function translationRoute(src: string, tgt: string): Promise<{ kind: 'chrome' } | { kind: 'model'; sizeMB: number } | null> {
  const s = base(src)
  const t = base(tgt)
  if (!s || !t || s === t) return null
  const T = chromeTranslator()
  if (T) {
    try {
      const a = await T.availability({ sourceLanguage: s, targetLanguage: t })
      if (a !== 'unavailable') return { kind: 'chrome' }
    } catch {
      /* fall through to the model */
    }
  }
  const m = pickTranslationModel(s, t)
  return m ? { kind: 'model', sizeMB: m.sizeMB } : null
}

/** Translate lines src → tgt on-device. Identity when the languages match. */
export async function translateLines(
  lines: readonly string[],
  src: string,
  tgt: string,
  onProgress?: ProgressCallback,
  signal?: AbortSignal,
): Promise<{ texts: string[]; via: 'chrome' | 'model' | 'none' }> {
  const s = base(src)
  const t = base(tgt)
  if (!lines.length || s === t) return { texts: [...lines], via: 'none' }
  const T = chromeTranslator()
  if (T) {
    let tr: ChromeTranslator | null = null
    try {
      const a = await T.availability({ sourceLanguage: s, targetLanguage: t })
      if (a !== 'unavailable') {
        tr = await T.create({
          sourceLanguage: s,
          targetLanguage: t,
          signal,
          monitor: (m) =>
            m.addEventListener('downloadprogress', (e) => onProgress?.({ stage: 'download', progress: Number((e as Event & { loaded?: number }).loaded ?? 0) })),
        })
        const out: string[] = []
        for (let i = 0; i < lines.length; i++) {
          if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
          out.push(lines[i].trim() ? await tr.translate(lines[i]) : '')
          onProgress?.({ stage: 'translate', progress: (i + 1) / lines.length })
        }
        return { texts: out, via: 'chrome' }
      }
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e
      console.warn('[dub] Chrome Translator unavailable, using the on-device model:', (e as Error).message)
    } finally {
      tr?.destroy?.()
    }
  }
  const model = pickTranslationModel(s, t)
  if (!model) throw new Error(`No on-device translation for ${s} → ${t}`)
  return { texts: await translateTexts(model, [...lines], onProgress, signal), via: 'model' }
}
