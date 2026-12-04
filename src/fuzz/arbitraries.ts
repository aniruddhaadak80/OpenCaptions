/**
 * Shared fast-check settings and generators for the property-based fuzz tests (`*.fuzz.test.ts`).
 * `FC_NUM_RUNS` raises the run count for the longer fuzz job (`npm run test:fuzz`).
 */
import fc from 'fast-check'
import type { Word } from '../engine'

export const NUM_RUNS = Number(process.env.FC_NUM_RUNS) || 200

/** Characters that tend to break subtitle formats: markup, ASS overrides, entities, line breaks, cue arrows. */
const NASTY = ['<', '>', '&', ';', '{', '}', '\\', '\n', '\r', '\r\n', '-->', '#', 'x', ' ', '\t', ',', '.', ':', '\uFEFF', 'অ', 'हि', '😀', 'a', 'Z', '0', '9']

/** Short strings built mostly from format-significant characters, plus fully arbitrary unicode. */
export const nastyString = (maxLength = 40) =>
  fc.oneof(
    fc.array(fc.constantFrom(...NASTY), { maxLength }).map((a) => a.join('')),
    fc.string({ unit: 'grapheme', maxLength }),
    fc.string({ unit: 'binary', maxLength }),
  )

/** A plausible word list: increasing, non-overlapping times on a 10 ms grid, arbitrary text. */
export const wordList = (text = nastyString(12)) =>
  fc
    .array(fc.record({ text, gap: fc.integer({ min: 0, max: 200 }), dur: fc.integer({ min: 2, max: 150 }) }), {
      minLength: 1,
      maxLength: 30,
    })
    .map((spec) => {
      let t = 0
      return spec.map(({ text: wt, gap, dur }, i): Word => {
        const start = (t + gap) / 100
        t += gap + dur
        return { id: `w${i}`, text: wt, start, end: t / 100 }
      })
    })
