/** Roman-script captions (Hinglish / Banglish) for the CLI and MCP server. */
import type { Transcript } from '../../../src/engine/types'
import { applyScript } from '../../../src/translit'

/**
 * The transcript with Bengali / Devanagari words written in Roman letters, word for word
 * (same ids and timings). English words are kept as they are.
 */
export function romanizeTranscript(t: Transcript, userDict: Readonly<Record<string, string>> = {}): Transcript {
  return { ...t, words: applyScript(t.words, { settings: { mode: 'roman', ai: false }, userDict, language: t.language }) }
}
