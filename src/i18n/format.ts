/**
 * A small, dependency-free subset of ICU MessageFormat:
 *
 *   'Saved'                                         plain text
 *   '{name} removed'                                 variable
 *   '{count, plural, one {# word} other {# words}}'  plural, CLDR categories via Intl.PluralRules
 *   '{count, plural, =0 {none} other {# left}}'      exact-value branches win over categories
 *
 * Inside a plural branch `#` is the number formatted for the locale, and `{var}` works as usual.
 * Numbers passed as variables are formatted with Intl.NumberFormat (locale digits; grouping only
 * from five digits so "1080" stays "1080"). Strings are inserted as given.
 */

export type Vars = Record<string, string | number>

const pluralCache = new Map<string, Intl.PluralRules>()
const numberCache = new Map<string, Intl.NumberFormat>()

export function pluralRules(tag: string): Intl.PluralRules {
  let pr = pluralCache.get(tag)
  if (!pr) {
    pr = new Intl.PluralRules(tag)
    pluralCache.set(tag, pr)
  }
  return pr
}

export function formatNum(n: number, tag: string): string {
  let nf = numberCache.get(tag)
  if (!nf) {
    // 'min2' groups only numbers with five or more digits; older engines ignore it and group.
    nf = new Intl.NumberFormat(tag, { maximumFractionDigits: 20, useGrouping: 'min2' as unknown as boolean })
    numberCache.set(tag, nf)
  }
  return nf.format(n)
}

const value = (v: string | number | undefined, tag: string): string =>
  v === undefined ? '' : typeof v === 'number' ? formatNum(v, tag) : v

/** Index of the brace that closes the one opened at `open`. */
function matchBrace(s: string, open: number): number {
  let depth = 0
  for (let i = open; i < s.length; i++) {
    if (s[i] === '{') depth++
    else if (s[i] === '}' && --depth === 0) return i
  }
  return -1
}

export interface PluralBlock {
  variable: string
  branches: Map<string, string>
}

/** Parse the body after "{var, plural," into its branches. Returns null when malformed. */
export function parseBranches(body: string): Map<string, string> | null {
  const branches = new Map<string, string>()
  let i = 0
  while (i < body.length) {
    while (i < body.length && /\s/.test(body[i])) i++
    if (i >= body.length) break
    const m = /^(=\d+(?:\.\d+)?|zero|one|two|few|many|other)\s*\{/.exec(body.slice(i))
    if (!m) return null
    const open = i + m[0].length - 1
    const close = matchBrace(body, open)
    if (close < 0) return null
    branches.set(m[1], body.slice(open + 1, close))
    i = close + 1
  }
  return branches.size ? branches : null
}

/** Every plural block in a message (top level only). */
export function pluralBlocks(msg: string): PluralBlock[] {
  const out: PluralBlock[] = []
  for (let i = 0; i < msg.length; i++) {
    if (msg[i] !== '{') continue
    const close = matchBrace(msg, i)
    if (close < 0) break
    const inner = msg.slice(i + 1, close)
    const m = /^\s*(\w+)\s*,\s*plural\s*,/.exec(inner)
    if (m) {
      const branches = parseBranches(inner.slice(m[0].length))
      if (branches) out.push({ variable: m[1], branches })
    }
    i = close
  }
  return out
}

/** Variable names a message uses, plain or plural, sorted and unique. */
export function messageVariables(msg: string): string[] {
  const names = new Set<string>()
  const walk = (s: string) => {
    for (let i = 0; i < s.length; i++) {
      if (s[i] !== '{') continue
      const close = matchBrace(s, i)
      if (close < 0) return
      const inner = s.slice(i + 1, close)
      const plural = /^\s*(\w+)\s*,\s*plural\s*,/.exec(inner)
      if (plural) {
        names.add(plural[1])
        for (const b of parseBranches(inner.slice(plural[0].length))?.values() ?? []) walk(b)
      } else if (/^\w+$/.test(inner)) names.add(inner)
      i = close
    }
  }
  walk(msg)
  return [...names].sort()
}

function render(msg: string, vars: Vars | undefined, tag: string, hash?: string): string {
  let out = ''
  for (let i = 0; i < msg.length; i++) {
    const ch = msg[i]
    if (ch === '#' && hash !== undefined) {
      out += hash
      continue
    }
    if (ch !== '{') {
      out += ch
      continue
    }
    const close = matchBrace(msg, i)
    if (close < 0) {
      out += msg.slice(i)
      break
    }
    const inner = msg.slice(i + 1, close)
    const plural = /^\s*(\w+)\s*,\s*plural\s*,/.exec(inner)
    if (plural) {
      const branches = parseBranches(inner.slice(plural[0].length))
      const raw = vars?.[plural[1]]
      const n = typeof raw === 'number' ? raw : Number(raw)
      if (branches && Number.isFinite(n)) {
        const branch = branches.get(`=${n}`) ?? branches.get(pluralRules(tag).select(n)) ?? branches.get('other') ?? ''
        out += render(branch, vars, tag, value(raw === undefined ? n : raw, tag))
      } else {
        out += value(raw, tag)
      }
    } else if (/^\w+$/.test(inner)) {
      out += vars && inner in vars ? value(vars[inner], tag) : `{${inner}}`
    } else {
      out += msg.slice(i, close + 1)
    }
    i = close
  }
  return out
}

/** Format a message for `tag` (BCP 47). Messages without braces are returned untouched. */
export function formatMessage(msg: string, vars: Vars | undefined, tag: string): string {
  if (!msg.includes('{')) return msg
  return render(msg, vars, tag)
}
