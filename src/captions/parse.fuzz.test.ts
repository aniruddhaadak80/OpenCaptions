import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { formatTimestamp, toJSON } from '../engine'
import { NUM_RUNS, nastyString, wordList } from '../fuzz/arbitraries'
import { cuesToWords, importTranscript, parseCues, parseTimestamp, stripTags } from './parse'

const opts = { numRuns: NUM_RUNS }

/** Run `fn`; a thrown Error is an accepted rejection (returns undefined), anything else thrown fails. */
function attempt<T>(fn: () => T): T | undefined {
  try {
    return fn()
  } catch (e) {
    expect(e).toBeInstanceOf(Error)
    return undefined
  }
}

/** Every word a parser hands the editor must be well-formed, whatever the file said. */
function expectValidWords(words: readonly unknown[]) {
  for (const w of words) {
    expect(w).toBeTypeOf('object')
    expect(w).not.toBeNull()
    const r = w as Record<string, unknown>
    expect(typeof r.id).toBe('string')
    expect(typeof r.text).toBe('string')
    expect(Number.isFinite(r.start)).toBe(true)
    expect(Number.isFinite(r.end)).toBe(true)
    expect(r.end as number).toBeGreaterThanOrEqual(r.start as number)
  }
}

describe('fuzz: parseTimestamp', () => {
  it('round-trips every SRT/VTT timestamp it formats', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 99 * 3_600_000 }), fc.constantFrom<',' | '.'>(',', '.'), (ms, sep) => {
        expect(parseTimestamp(formatTimestamp(ms / 1000, sep))).toBeCloseTo(ms / 1000, 6)
      }),
      opts,
    )
  })

  it('returns a finite number or throws a plain Error on any input', () => {
    fc.assert(
      fc.property(nastyString(), (s) => {
        const t = attempt(() => parseTimestamp(s))
        if (t !== undefined) expect(Number.isFinite(t)).toBe(true)
      }),
      opts,
    )
  })
})

describe('fuzz: stripTags', () => {
  it('never throws, never grows the text, and leaves markup-free text untouched', () => {
    fc.assert(
      fc.property(nastyString(80), (s) => {
        const out = stripTags(s)
        expect(out.length).toBeLessThanOrEqual(s.length)
        if (!/[<&{]/.test(s)) expect(out).toBe(s)
      }),
      opts,
    )
  })

  it('removes every tag, so no `<` survives that was not written as an entity', () => {
    fc.assert(
      fc.property(nastyString(80), (s) => {
        if (!s.includes('&')) expect(stripTags(s)).not.toMatch(/[<]/)
      }),
      opts,
    )
  })
})

describe('fuzz: parseCues / importTranscript (.srt, .vtt)', () => {
  it('returns well-formed cues or throws a plain Error on arbitrary files', () => {
    const file = fc.oneof(
      nastyString(400),
      fc
        .array(
          fc.tuple(nastyString(14), nastyString(14), nastyString(30)).map(([a, b, t]) => `${a} --> ${b}\n${t}`),
          { maxLength: 8 },
        )
        .map((blocks) => blocks.join('\n\n')),
    )
    fc.assert(
      fc.property(file, fc.constantFrom('a.srt', 'a.vtt'), (content, name) => {
        const cues = attempt(() => parseCues(content))
        if (!cues) return
        for (const c of cues) {
          expect(c.end).toBeGreaterThan(c.start)
          expect(c.text).not.toBe('')
          expect(c.text).not.toMatch(/\n/)
        }
        expectValidWords(cuesToWords(cues))
        const t = attempt(() => importTranscript(name, content, 10))
        if (t) expectValidWords(t.words)
      }),
      opts,
    )
  })
})

describe('fuzz: importTranscript (.json project / transcript files)', () => {
  it('rejects or sanitises any JSON value: words are always well-formed', () => {
    const wordish = fc.oneof(
      fc.anything(),
      fc.record(
        { id: fc.anything(), text: fc.anything(), start: fc.oneof(fc.double(), fc.anything()), end: fc.oneof(fc.double(), fc.anything()) },
        { requiredKeys: [] },
      ),
    )
    const doc = fc.oneof(
      fc.jsonValue(),
      fc.record(
        {
          transcript: fc.oneof(
            fc.anything(),
            fc.record(
              { language: fc.anything(), durationSec: fc.oneof(fc.double(), fc.anything()), words: fc.oneof(fc.array(wordish, { maxLength: 6 }), fc.anything()) },
              { requiredKeys: [] },
            ),
          ),
          pages: fc.anything(),
        },
        { requiredKeys: [] },
      ),
    )
    fc.assert(
      fc.property(doc, fc.double({ min: 0, max: 1e4, noNaN: true }), (value, dur) => {
        let text: string
        try {
          text = JSON.stringify(value) ?? 'null'
        } catch {
          return // BigInt etc. cannot be a file anyway
        }
        const t = attempt(() => importTranscript('project.json', text, dur))
        if (!t) return
        expectValidWords(t.words)
        expect(typeof t.language).toBe('string')
        expect(Number.isFinite(t.durationSec)).toBe(true)
      }),
      opts,
    )
  })

  it('round-trips its own exports unchanged', () => {
    fc.assert(
      fc.property(wordList(), (words) => {
        const tr = { language: 'bn', durationSec: 60, words }
        expect(importTranscript('x.json', toJSON(tr), 1)).toEqual(tr)
      }),
      opts,
    )
  })

  it('does not pollute Object.prototype through __proto__ keys', () => {
    importTranscript('x.json', '{"__proto__":{"polluted":1},"transcript":{"__proto__":{"polluted":2},"words":[{"__proto__":{"polluted":3},"id":"a","text":"hi","start":0,"end":1}]}}', 1)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })
})
