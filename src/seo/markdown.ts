/**
 * A small Markdown renderer for our own docs (CHANGELOG.md, docs/ROADMAP.md) on the changelog and
 * roadmap pages. It builds React elements, never HTML strings, so nothing in the file can inject
 * markup. Supported: ## to #### headings (level-1 headings are dropped: the page has its own h1),
 * paragraphs, bullet and numbered lists, pipe tables, block quotes, `code`, **bold**, _emphasis_
 * and [links](url). Links go through `resolveLink`; anything that is not http(s), a site path or
 * an #anchor is rendered as plain text.
 */
export type Inline =
  | { t: 'text'; v: string }
  | { t: 'code'; v: string }
  | { t: 'strong'; c: Inline[] }
  | { t: 'em'; c: Inline[] }
  | { t: 'link'; href: string; c: Inline[] }

export type Block =
  | { t: 'h'; level: 2 | 3 | 4; id: string; c: Inline[] }
  | { t: 'p'; c: Inline[] }
  | { t: 'ul' | 'ol'; items: Inline[][] }
  | { t: 'table'; head: Inline[][]; rows: Inline[][][] }
  | { t: 'quote'; c: Inline[] }

/** GitHub-style heading anchor: lowercase, punctuation and emoji dropped, spaces to hyphens. */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-')
}

function plain(nodes: Inline[]): string {
  return nodes.map((n) => (n.t === 'text' || n.t === 'code' ? n.v : plain(n.c))).join('')
}

/** Inline Markdown to a node list. */
export function parseInline(src: string): Inline[] {
  const out: Inline[] = []
  let text = ''
  const flush = () => {
    if (text) out.push({ t: 'text', v: text })
    text = ''
  }
  let i = 0
  while (i < src.length) {
    const ch = src[i]
    if (ch === '\\' && i + 1 < src.length) {
      text += src[i + 1]
      i += 2
      continue
    }
    if (ch === '`') {
      const end = src.indexOf('`', i + 1)
      if (end > i) {
        flush()
        out.push({ t: 'code', v: src.slice(i + 1, end) })
        i = end + 1
        continue
      }
    }
    if (src.startsWith('**', i) && (i === 0 || !/[\p{L}\p{N}]/u.test(src[i - 1]))) {
      const end = src.indexOf('**', i + 2)
      if (end > i + 2) {
        flush()
        out.push({ t: 'strong', c: parseInline(src.slice(i + 2, end)) })
        i = end + 2
        continue
      }
    }
    if (ch === '_' && (i === 0 || /\s|\(/.test(src[i - 1]))) {
      const end = src.indexOf('_', i + 1)
      if (end > i + 1 && (end === src.length - 1 || /[\s.,;:!?)]/.test(src[end + 1]))) {
        flush()
        out.push({ t: 'em', c: parseInline(src.slice(i + 1, end)) })
        i = end + 1
        continue
      }
    }
    if (ch === '[') {
      // [label](href): labels may contain one level of brackets, hrefs no spaces or ')'.
      let depth = 0
      let close = -1
      for (let k = i; k < src.length; k++) {
        if (src[k] === '[') depth++
        else if (src[k] === ']' && --depth === 0) {
          close = k
          break
        }
      }
      if (close > i && src[close + 1] === '(') {
        const end = src.indexOf(')', close + 2)
        const href = end > close ? src.slice(close + 2, end).trim() : ''
        if (href && !/\s/.test(href)) {
          flush()
          out.push({ t: 'link', href, c: parseInline(src.slice(i + 1, close)) })
          i = end + 1
          continue
        }
      }
    }
    text += ch
    i++
  }
  flush()
  return out
}

const cells = (row: string) =>
  row
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => parseInline(c.trim()))

/** Block-level Markdown to a list of blocks. */
export function parseMarkdown(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n')
  const blocks: Block[] = []
  const ids = new Map<string, number>()
  const uniqueId = (text: string) => {
    const base = slugify(text).replace(/^-+|-+$/g, '') || 'section'
    const n = ids.get(base) ?? 0
    ids.set(base, n + 1)
    return n ? `${base}-${n}` : base
  }
  let para: string[] = []
  const flushPara = () => {
    if (para.length) blocks.push({ t: 'p', c: parseInline(para.join(' ')) })
    para = []
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const trimmed = line.trim()
    if (!trimmed) {
      flushPara()
      continue
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(trimmed)
    if (h) {
      flushPara()
      const level = h[1].length
      if (level === 1) continue
      const c = parseInline(h[2].replace(/\s+#+$/, ''))
      blocks.push({ t: 'h', level: Math.min(level, 4) as 2 | 3 | 4, id: uniqueId(plain(c)), c })
      continue
    }
    if (trimmed.startsWith('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1])) {
      flushPara()
      const head = cells(trimmed)
      const rows: Inline[][][] = []
      i += 2
      while (i < lines.length && lines[i].trim().startsWith('|')) rows.push(cells(lines[i++]))
      i--
      blocks.push({ t: 'table', head, rows })
      continue
    }
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line)
    const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line)
    if (bullet || numbered) {
      flushPara()
      const kind = bullet ? 'ul' : 'ol'
      const re = kind === 'ul' ? /^\s*[-*+]\s+(.*)$/ : /^\s*\d+[.)]\s+(.*)$/
      const items: string[] = []
      while (i < lines.length) {
        const m = re.exec(lines[i])
        if (m) items.push(m[1])
        else if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length) items[items.length - 1] += ` ${lines[i].trim()}`
        else break
        i++
      }
      i--
      blocks.push({ t: kind, items: items.map(parseInline) })
      continue
    }
    if (trimmed.startsWith('>')) {
      flushPara()
      const quote: string[] = []
      while (i < lines.length && lines[i].trim().startsWith('>')) quote.push(lines[i++].trim().replace(/^>\s?/, ''))
      i--
      blocks.push({ t: 'quote', c: parseInline(quote.join(' ')) })
      continue
    }
    para.push(trimmed)
  }
  flushPara()
  return blocks
}

export interface ResolvedLink {
  href: string
  external: boolean
}

/** Maps a Markdown href to a safe link, or null to render the label as plain text. */
export type LinkResolver = (href: string) => ResolvedLink | null

/** Default resolver: absolute http(s) URLs open in a new tab, #anchors stay on the page. */
export const safeLink: LinkResolver = (href) => {
  if (href.startsWith('#')) return { href, external: false }
  try {
    const u = new URL(href)
    if (u.protocol === 'https:' || u.protocol === 'http:') return { href: u.href, external: true }
  } catch {
    /* relative: the caller's resolver decides */
  }
  return null
}

