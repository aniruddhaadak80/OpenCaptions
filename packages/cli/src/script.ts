/** Script-guided captions for the CLI / MCP: align a script file to the transcript's word timings. */
import { open } from 'node:fs/promises'
import type { Transcript } from '../../../src/engine/types'
import { alignScript, type AlignStats } from '../../../src/script-align/align'

const MAX_BYTES = 4 * 1024 * 1024

/**
 * Read a script file of at most 4 MB. The file is opened once and both the size check and the
 * read go through that handle, so the path cannot be swapped for another file between the two
 * (no stat-then-read race). The read is also bounded, in case the file grows after the check.
 */
export async function readScript(path: string): Promise<string> {
  const tooBig = () => new Error(`Script ${path} is larger than 4 MB`)
  const fh = await open(path, 'r')
  try {
    const { size } = await fh.stat()
    if (size > MAX_BYTES) throw tooBig()
    // One byte more than the limit tells a file that grew past it from one that is exactly 4 MB.
    const buf = Buffer.alloc(Math.min(MAX_BYTES + 1, Math.max(size, 64 * 1024)))
    let total = 0
    for (;;) {
      if (total === buf.length) {
        if (buf.length > MAX_BYTES) throw tooBig()
        break
      }
      const { bytesRead } = await fh.read(buf, total, buf.length - total, total)
      if (bytesRead === 0) break
      total += bytesRead
    }
    if (total > MAX_BYTES) throw tooBig()
    return buf.subarray(0, total).toString('utf8')
  } finally {
    await fh.close()
  }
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
