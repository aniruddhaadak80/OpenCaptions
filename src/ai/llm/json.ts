/**
 * Tolerant JSON extraction for small-LLM output. Models of this size often wrap the answer in
 * a code fence, add a sentence before it, use curly quotes or trailing commas, or run out of
 * tokens before closing the last bracket. We repair only those cases; anything else is a parse
 * failure and the caller falls back to the rule-based result.
 */

const MAX_INPUT = 20_000

/** Index of the first `{` or `[` (whichever comes first), or -1. */
function firstOpen(s: string): number {
  const a = s.indexOf('{')
  const b = s.indexOf('[')
  if (a < 0) return b
  if (b < 0) return a
  return Math.min(a, b)
}

/**
 * Cut the first balanced JSON value out of `s`. If the text ends before the value closes,
 * returns the prefix with the missing closers appended (after dropping a dangling partial item).
 */
export function sliceJson(s: string): string | null {
  const start = firstOpen(s)
  if (start < 0) return null
  const stack: string[] = []
  let inStr = false
  let esc = false
  let lastSafe = -1 // index after the last complete element (a `,` at the current depth)
  for (let i = start; i < s.length; i++) {
    const c = s[i]
    if (inStr) {
      if (esc) esc = false
      else if (c === '\\') esc = true
      else if (c === '"') inStr = false
      continue
    }
    if (c === '"') inStr = true
    else if (c === '{') stack.push('}')
    else if (c === '[') stack.push(']')
    else if (c === '}' || c === ']') {
      if (stack.pop() !== c) return null
      if (!stack.length) return s.slice(start, i + 1)
    } else if (c === ',') lastSafe = i
  }
  // Truncated: keep complete elements only, then close what is open at that point.
  if (lastSafe < 0) return null
  const head = s.slice(start, lastSafe)
  const open: string[] = []
  inStr = false
  esc = false
  for (const c of head) {
    if (inStr) {
      if (esc) esc = false
      else if (c === '\\') esc = true
      else if (c === '"') inStr = false
      continue
    }
    if (c === '"') inStr = true
    else if (c === '{') open.push('}')
    else if (c === '[') open.push(']')
    else if (c === '}' || c === ']') open.pop()
  }
  if (inStr) return null
  return head + open.reverse().join('')
}

/** Undo the most common small-model JSON mistakes. */
export function repairJson(s: string): string {
  return (
    s
      .replace(/[“”„‟]/g, '"')
      .replace(/[‘’]/g, "'")
      // 'key': -> "key":
      .replace(/([{,]\s*)'([^'"\n]{1,40})'\s*:/g, '$1"$2":')
      // bare keys: {key: -> {"key":
      .replace(/([{,]\s*)([A-Za-z_][A-Za-z0-9_]{0,40})\s*:/g, '$1"$2":')
      // trailing commas
      .replace(/,\s*([}\]])/g, '$1')
  )
}

/** Parse the first JSON value in a model's output, or null. */
export function extractJson(raw: string): unknown {
  if (typeof raw !== 'string' || !raw) return null
  const text = raw.slice(0, MAX_INPUT).replace(/```(?:json)?/gi, '')
  const slice = sliceJson(text)
  if (!slice) return null
  for (const candidate of [slice, repairJson(slice)]) {
    try {
      return JSON.parse(candidate) as unknown
    } catch {
      /* try the repaired version */
    }
  }
  return null
}
