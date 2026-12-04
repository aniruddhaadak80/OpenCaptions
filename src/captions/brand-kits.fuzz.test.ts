import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { NUM_RUNS } from '../fuzz/arbitraries'
import { KIT_KIND, parseKitFile, sanitizeBrand } from './brand-kits'

const opts = { numRuns: NUM_RUNS }

const brandish = fc.record(
  {
    fontFamily: fc.anything(),
    textColor: fc.oneof(fc.constantFrom('#fff', '#FFD400CC', 'red', 'rgb(1,2,3)', 'url(javascript:x)', 'red;}body{x'), fc.anything()),
    activeColor: fc.anything(),
    positionY: fc.oneof(fc.double(), fc.anything()),
    positionX: fc.oneof(fc.double(), fc.anything()),
    scale: fc.oneof(fc.double(), fc.anything()),
    safeZone: fc.oneof(fc.constantFrom('none', 'tiktok', 'reels', 'shorts', 'evil'), fc.anything()),
  },
  { requiredKeys: [] },
)

describe('fuzz: brand-kit files (.ockit.json)', () => {
  it('sanitizeBrand is total, clamped and idempotent', () => {
    fc.assert(
      fc.property(fc.oneof(brandish, fc.anything()), (raw) => {
        const b = sanitizeBrand(raw)
        expect(b.positionY).toBeGreaterThanOrEqual(0.05)
        expect(b.positionY).toBeLessThanOrEqual(0.95)
        expect(b.scale).toBeGreaterThanOrEqual(0.5)
        expect(b.scale).toBeLessThanOrEqual(1.8)
        for (const c of [b.textColor, b.activeColor, b.emphasisColor]) if (c !== null) expect(c).not.toMatch(/[;:{}<>"']/)
        expect(sanitizeBrand(b)).toEqual(b)
      }),
      opts,
    )
  })

  it('parseKitFile never throws on any text and only returns sanitised kits', () => {
    const file = fc.oneof(
      fc.string({ unit: 'binary', maxLength: 200 }),
      fc.jsonValue().map((v) => JSON.stringify(v)),
      fc
        .record({ kind: fc.oneof(fc.constant(KIT_KIND), fc.anything()), kits: fc.array(fc.record({ name: fc.anything(), brand: brandish, fonts: fc.anything() }, { requiredKeys: [] }), { maxLength: 4 }) }, { requiredKeys: [] })
        .map((v) => JSON.stringify(v) ?? 'null'),
    )
    fc.assert(
      fc.property(file, (text) => {
        const r = parseKitFile(text)
        if (!r.ok) return
        expect(r.kits.length).toBeGreaterThan(0)
        expect(r.kits.length).toBeLessThanOrEqual(50)
        for (const k of r.kits) {
          expect(typeof k.name).toBe('string')
          expect(sanitizeBrand(k.brand)).toEqual(k.brand)
          for (const f of k.fonts ?? []) expect(f.data).toMatch(/^[A-Za-z0-9+/=\s]+$/)
        }
      }),
      opts,
    )
  })
})
