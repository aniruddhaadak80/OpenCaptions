import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DARK_THEMES, THEME_COLOR, THEMES, type Theme } from '../app/theme'
import { contrastRatio } from '../lib/contrast'

const css = readFileSync(resolve(__dirname, 'index.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const html = readFileSync(resolve(__dirname, '../../index.html'), 'utf8')

/** Token declarations of the rule whose selector list mentions `sel`. */
function block(sel: string): Record<string, string> {
  const out: Record<string, string> = {}
  const re = /([^{}]+)\{([^{}]*)\}/g
  for (const m of css.matchAll(re)) {
    const selectors = m[1].split(',').map((x) => x.trim().replace(/\s+/g, ' '))
    if (!selectors.includes(sel)) continue
    for (const d of m[2].matchAll(/(--oc-[\w-]+):\s*([^;]+);/g)) out[d[1]] = d[2].trim()
  }
  return out
}

/** Resolved tokens for a theme: base (light or dark) plus its own overrides. */
function tokens(theme: Theme): Record<string, string> {
  const base = DARK_THEMES.has(theme) ? { ...block(':root'), ...block('.dark') } : block(':root')
  return { ...base, ...block(`[data-theme='${theme}']`) }
}

const TEXT = ['--oc-fg', '--oc-muted', '--oc-faint', '--oc-cut', '--oc-ok', '--oc-brand'] as const
const SURFACES = ['--oc-bg', '--oc-surface', '--oc-raised'] as const

describe('themes', () => {
  it.each(THEMES)('%s: every text token passes WCAG AA (4.5:1) on every surface', (theme) => {
    const tk = tokens(theme)
    for (const fg of TEXT)
      for (const bg of SURFACES) {
        expect(tk[fg], `${theme} ${fg}`).toMatch(/^#[0-9a-f]{6}$/i)
        expect(tk[bg], `${theme} ${bg}`).toMatch(/^#[0-9a-f]{6}$/i)
        const ratio = contrastRatio(tk[fg], tk[bg])
        expect(ratio, `${theme}: ${fg} ${tk[fg]} on ${bg} ${tk[bg]} = ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(4.5)
      }
    expect(contrastRatio(tk['--oc-accent-fg'], tk['--oc-accent']), `${theme} accent`).toBeGreaterThanOrEqual(4.5)
  })

  it('high contrast reaches AAA (7:1) for body and secondary text', () => {
    const tk = tokens('contrast')
    for (const fg of ['--oc-fg', '--oc-muted'] as const)
      for (const bg of SURFACES) expect(contrastRatio(tk[fg], tk[bg])).toBeGreaterThanOrEqual(7)
  })

  it('the browser theme colour is each theme background', () => {
    for (const th of THEMES) expect(THEME_COLOR[th].toLowerCase()).toBe(tokens(th)['--oc-bg'].toLowerCase())
  })

  it('the index.html boot script knows every theme and its dark base', () => {
    const script = html.slice(html.indexOf("localStorage.getItem('oc:theme')"))
    for (const th of THEMES) {
      expect(script).toContain(`${th}: '${THEME_COLOR[th]}'`)
      expect(script.includes(`t === '${th}'`)).toBe(DARK_THEMES.has(th))
    }
  })

  it('native select options get an explicit surface and text colour', () => {
    expect(css).toMatch(/select option,\s*select optgroup\s*\{\s*background-color: var\(--oc-surface\);\s*color: var\(--oc-fg\);/)
  })
})
