import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ensureScriptFonts,
  INDIC_FAMILIES,
  isScriptFontReady,
  MONO_FONT_STACK,
  resetScriptFontsForTest,
  scriptFamiliesFor,
  UI_FONT_STACK,
} from './script-fonts'

const root = resolve(__dirname, '../..')
const css = (p: string) => readFileSync(resolve(root, p), 'utf8')

describe('scriptFamiliesFor', () => {
  it('finds Bengali and Devanagari, nothing for Latin', () => {
    expect(scriptFamiliesFor('hello world 123 → ok')).toEqual([])
    expect(scriptFamiliesFor('আমি বাংলায় কথা বলি')).toEqual(['Noto Sans Bengali'])
    expect(scriptFamiliesFor('नमस्ते दोस्तों')).toEqual(['Noto Sans Devanagari'])
    expect(scriptFamiliesFor('hi नमस्ते and নমস্কার')).toEqual(['Noto Sans Bengali', 'Noto Sans Devanagari'])
  })
  it('treats the danda (shared by both scripts) as Devanagari only', () => {
    expect(scriptFamiliesFor('।')).toEqual(['Noto Sans Devanagari'])
  })
})

describe('canvas font stacks', () => {
  it('put the Indic faces after the Latin face and before the generic family', () => {
    for (const [stack, latin, generic] of [
      [UI_FONT_STACK, '"Geist Variable"', 'sans-serif'],
      [MONO_FONT_STACK, '"Geist Mono Variable"', 'monospace'],
    ] as const) {
      const i = stack.indexOf(latin)
      const g = stack.lastIndexOf(generic)
      expect(i).toBe(0)
      for (const f of INDIC_FAMILIES) {
        const k = stack.indexOf(`"${f}"`)
        expect(k).toBeGreaterThan(i)
        expect(k).toBeLessThan(g)
      }
    }
  })
})

describe('ensureScriptFonts', () => {
  let load: ReturnType<typeof vi.fn>
  beforeEach(() => {
    resetScriptFontsForTest()
    load = vi.fn(async () => [{}] as unknown as FontFace[])
    Object.defineProperty(document, 'fonts', { configurable: true, value: { load } })
  })
  afterEach(() => {
    Reflect.deleteProperty(document, 'fonts')
  })

  it('loads nothing for Latin text', async () => {
    expect(await ensureScriptFonts('Hello there', 600)).toBe(false)
    expect(load).not.toHaveBeenCalled()
  })

  it('loads only the faces the text needs, once per weight', async () => {
    expect(await ensureScriptFonts('नमस्ते', 600)).toBe(true)
    expect(load).toHaveBeenCalledTimes(1)
    expect(load.mock.calls[0][0]).toBe('600 16px "Noto Sans Devanagari"')
    expect(isScriptFontReady('Noto Sans Devanagari', 600)).toBe(true)
    // Already loaded: no second request, nothing to redraw.
    expect(await ensureScriptFonts('दोस्तों', 600)).toBe(false)
    expect(load).toHaveBeenCalledTimes(1)
    // A different weight is a different face.
    expect(await ensureScriptFonts('दोस्तों', 400)).toBe(true)
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('shares one request between concurrent callers', async () => {
    const [a, b] = await Promise.all([ensureScriptFonts('বাংলা', 600), ensureScriptFonts('বাংলা', 600)])
    expect(a).toBe(true)
    expect(b).toBe(true)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('reports false when the face fails to load or matches nothing', async () => {
    load.mockRejectedValueOnce(new Error('offline'))
    expect(await ensureScriptFonts('বাংলা', 700)).toBe(false)
    expect(isScriptFontReady('Noto Sans Bengali', 700)).toBe(false)
    load.mockResolvedValueOnce([])
    expect(await ensureScriptFonts('বাংলা', 700)).toBe(false)
  })

  it('is a no-op without a FontFaceSet', async () => {
    Reflect.deleteProperty(document, 'fonts')
    expect(await ensureScriptFonts('বাংলা', 400)).toBe(false)
  })
})

describe('stylesheets', () => {
  it('every interface font stack (sans, display, mono) falls back to Noto Sans Bengali and Devanagari', () => {
    const index = css('src/styles/index.css')
    for (const token of ['--font-sans', '--font-display', '--font-mono']) {
      const line = index.split('\n').find((l) => l.trim().startsWith(`${token}:`))
      expect(line, token).toBeTruthy()
      for (const f of INDIC_FAMILIES) expect(line, token).toContain(`'${f}'`)
    }
  })

  it('the self-hosted Indic faces are subset, swap and lazy (unicode-range on every face)', () => {
    const faces = css('src/styles/indic-fonts.css').match(/@font-face\s*{[^}]*}/g) ?? []
    expect(faces).toHaveLength(8)
    for (const face of faces) {
      expect(face).toMatch(/font-display:\s*swap/)
      expect(face).toMatch(/unicode-range:\s*U\+/)
      expect(face).toMatch(/-(bengali|devanagari)-\d00-normal\.woff2/)
      expect(face).not.toMatch(/latin/)
    }
    for (const f of INDIC_FAMILIES)
      for (const w of [400, 500, 600, 700])
        expect(faces.some((face) => face.includes(`'${f}'`) && face.includes(`font-weight: ${w};`)), `${f} ${w}`).toBe(true)
  })

  it('no other file imports an Indic face without a unicode-range', () => {
    for (const p of ['src/lib/indic-css.ts', 'src/captions/fonts.ts']) {
      expect(css(p)).not.toMatch(/@fontsource\/noto-sans-(bengali|devanagari)\//)
      expect(css(p)).toContain('indic-fonts.css')
    }
  })
})
