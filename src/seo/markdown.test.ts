import { describe, expect, it } from 'vitest'
import changelog from '../../CHANGELOG.md?raw'
import roadmap from '../../docs/ROADMAP.md?raw'
import { parseInline, parseMarkdown, safeLink, slugify } from './markdown'

describe('markdown parser', () => {
  it('parses inline code, bold, emphasis and links', () => {
    expect(parseInline('a `x` **b** _c_ [d](https://e.example/f)')).toEqual([
      { t: 'text', v: 'a ' },
      { t: 'code', v: 'x' },
      { t: 'text', v: ' ' },
      { t: 'strong', c: [{ t: 'text', v: 'b' }] },
      { t: 'text', v: ' ' },
      { t: 'em', c: [{ t: 'text', v: 'c' }] },
      { t: 'text', v: ' ' },
      { t: 'link', href: 'https://e.example/f', c: [{ t: 'text', v: 'd' }] },
    ])
  })

  it('does not treat a starred word (f**k) as bold', () => {
    const nodes = parseInline('starred captions (f**k) or **bold**')
    expect(nodes[0]).toEqual({ t: 'text', v: 'starred captions (f**k) or ' })
    expect(nodes[1]).toEqual({ t: 'strong', c: [{ t: 'text', v: 'bold' }] })
  })

  it('drops level-1 headings and gives others unique GitHub-style ids', () => {
    const blocks = parseMarkdown('# Title\n\n## 🚧 In progress\n\n### Features\n\n### Features\n')
    expect(blocks.map((b) => (b.t === 'h' ? `${b.level}:${b.id}` : b.t))).toEqual(['2:in-progress', '3:features', '3:features-1'])
    expect(slugify('How items are ranked')).toBe('how-items-are-ranked')
  })

  it('parses lists, tables, quotes and paragraphs', () => {
    const blocks = parseMarkdown('para one\nstill one\n\n* a\n* b\n\n1. x\n2. y\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n> quote')
    expect(blocks.map((b) => b.t)).toEqual(['p', 'ul', 'ol', 'table', 'quote'])
    const table = blocks[3] as Extract<(typeof blocks)[number], { t: 'table' }>
    expect(table.rows).toHaveLength(1)
    expect(table.head).toHaveLength(2)
  })

  it('only allows http(s) and #anchor links by default', () => {
    expect(safeLink('https://github.com')).toEqual({ href: 'https://github.com/', external: true })
    expect(safeLink('#x')).toEqual({ href: '#x', external: false })
    expect(safeLink('javascript:alert(1)')).toBeNull()
    expect(safeLink('data:text/html,hi')).toBeNull()
    expect(safeLink('../CONTRIBUTING.md')).toBeNull()
  })

  it('renders the real CHANGELOG.md and ROADMAP.md with headings and no level-1 heading', () => {
    for (const src of [changelog, roadmap]) {
      const blocks = parseMarkdown(src)
      expect(blocks.some((b) => b.t === 'h' && b.level === 2)).toBe(true)
      const ids = blocks.flatMap((b) => (b.t === 'h' ? [b.id] : []))
      expect(new Set(ids).size).toBe(ids.length)
    }
    expect(parseMarkdown(roadmap).some((b) => b.t === 'table')).toBe(true)
    expect(parseMarkdown(roadmap).some((b) => b.t === 'h' && b.id === 'how-items-are-ranked')).toBe(true)
  })
})
