/**
 * Apply a corrected sentence to timed words. Unchanged words (matched by an LCS over
 * normalised tokens) keep their id, timing, styling and cut state, so per-word emphasis, colour
 * and emoji survive a fix. Replaced runs share the time span of the words they replace; inserted
 * words borrow time from their neighbours' gap.
 */
import type { EditorWord } from '../../timeline/edit'

const norm = (t: string) =>
  t
    .toLocaleLowerCase()
    .normalize('NFC')
    .replace(/[’']/g, '')
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')

/** Pairs [i, j] of matched indices (old word i == new token j), in order. */
export function lcsPairs(a: readonly string[], b: readonly string[]): [number, number][] {
  const n = a.length
  const m = b.length
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] && a[i] !== '' ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
  const pairs: [number, number][] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j] && a[i] !== '') {
      pairs.push([i, j])
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) i++
    else j++
  }
  return pairs
}

/**
 * New word list for `words` (one caption sentence) after rewriting its text to `text`.
 * `idPrefix` must be unique per edit so new ids never collide.
 */
export function rewriteWords(words: readonly EditorWord[], text: string, idPrefix: string): EditorWord[] {
  const tokens = text.trim().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  if (!tokens.length) return []
  const pairs = lcsPairs(
    words.map((w) => norm(w.text)),
    tokens.map(norm),
  )
  const out: EditorWord[] = []
  let nextId = 0
  // Walk anchor to anchor; the stretch between two anchors is a replaced run.
  const anchors: [number, number][] = [[-1, -1], ...pairs, [words.length, tokens.length]]
  for (let k = 0; k < anchors.length - 1; k++) {
    const [ai, aj] = anchors[k]
    const [bi, bj] = anchors[k + 1]
    if (ai >= 0) {
      const w = words[ai]
      out.push(w.text === tokens[aj] ? w : { ...w, text: tokens[aj], isFiller: false })
    }
    const oldRun = words.slice(ai + 1, bi)
    const newRun = tokens.slice(aj + 1, bj)
    if (!newRun.length) continue
    // Time span for the new run: the replaced words, or the gap between the anchors.
    const prevEnd = ai >= 0 ? words[ai].end : words[0].start
    const nextStart = bi < words.length ? words[bi].start : words[words.length - 1].end
    let start = oldRun.length ? oldRun[0].start : prevEnd
    let end = oldRun.length ? oldRun[oldRun.length - 1].end : nextStart
    if (end - start < 0.05 * newRun.length) {
      // No room (an insertion between touching words): share the previous word's time span.
      const last = out.length - 1
      if (last >= 0) {
        const prev = out[last]
        const mid = prev.start + (prev.end - prev.start) * 0.55
        out[last] = { ...prev, end: mid }
        start = mid
        end = Math.max(end, prev.end)
      } else {
        end = Math.max(end, start + 0.05 * newRun.length)
      }
    }
    const total = newRun.reduce((s, tk) => s + tk.length + 1, 0)
    let t = start
    const template = oldRun[0] ?? (ai >= 0 ? words[ai] : words[0])
    const allCut = oldRun.length > 0 && oldRun.every((w) => w.cut)
    newRun.forEach((tk, n) => {
      const dur = ((end - start) * (tk.length + 1)) / total
      const reuse = oldRun.length === newRun.length ? oldRun[n] : undefined
      const { cut: _c, brk: _b, ...base } = reuse ?? template
      void _c
      void _b
      const w: EditorWord = { ...base, id: reuse?.id ?? `${idPrefix}.${nextId++}`, text: tk, start: t, end: t + dur, isFiller: false }
      if (allCut) w.cut = true
      out.push(w)
      t += dur
    })
  }
  // Keep a manual caption break that sat on the first word.
  if (out.length && words[0].brk && out[0].id !== words[0].id) out[0] = { ...out[0], brk: words[0].brk }
  return out
}
