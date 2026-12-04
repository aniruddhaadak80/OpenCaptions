import { describe, expect, it } from 'vitest'
import { BN, EN, HI, LOCALES, toChromeMessages } from '../src/shared/i18n'

const placeholders = (s: string) => [...s.matchAll(/\$(\d)/g)].map((m) => m[1]).sort()

describe('extension i18n', () => {
  it('has every key in bn and hi with the same placeholders', () => {
    for (const dict of [BN, HI]) {
      expect(Object.keys(dict).sort()).toEqual(Object.keys(EN).sort())
      for (const [k, v] of Object.entries(EN)) {
        expect(dict[k as keyof typeof EN].trim().length, k).toBeGreaterThan(0)
        expect(placeholders(dict[k as keyof typeof EN]), k).toEqual(placeholders(v))
      }
    }
  })
  it('keeps Web Store limits (name 75, description 132 characters)', () => {
    for (const d of Object.values(LOCALES)) {
      expect([...d.extName].length).toBeLessThanOrEqual(75)
      expect([...d.extDescription].length).toBeLessThanOrEqual(132)
    }
  })
  it('converts $1 to Chrome placeholders', () => {
    expect(toChromeMessages({ a: 'Loading: $1%', b: 'plain', c: '$1 and $2' })).toEqual({
      a: { message: 'Loading: $P1$%', placeholders: { p1: { content: '$1' } } },
      b: { message: 'plain' },
      c: { message: '$P1$ and $P2$', placeholders: { p1: { content: '$1' }, p2: { content: '$2' } } },
    })
  })
})
