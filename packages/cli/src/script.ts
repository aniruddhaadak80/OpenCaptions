/** Script-guided captions for the CLI / MCP: align a script file to the transcript's word timings. */
import { readFile, stat } from 'node:fs/promises'
import type { Transcript } from '../../../src/engine/types'
import { alignScript, type AlignStats } from '../../../src/script-align/align'

const MAX_BYTES = 4 * 1024 * 1024

export async function readScript(path: string): Promise<string> {
  const s = await stat(path)
  if (s.size > MAX_BYTES) throw new Error(`Script ${path} is larger than 4 MB`)
  return readFile(path, 'utf8')
}

/** The transcript with the script's spelling on Whisper's timing (review marks dropped from the words). */
export function applyScriptToTranscript(t: Transcript, script: string, opts: { lineBreaks?: boolean } = {}): { transcript: Transcript; stats: AlignStats } {
  const res = alignScript(t.words, script, { language: t.language, lineBreaks: opts.lineBreaks })
  const words = res.words.map(({ script: _mark, brk: _brk, ...w }) => {
    void _mark
    void _brk
    return w
  })
  return { transcript: { ...t, words }, stats: res.stats }
}
