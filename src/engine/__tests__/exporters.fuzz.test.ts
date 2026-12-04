import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { parseCues, stripTags } from '../../captions/parse'
import { NUM_RUNS, wordList } from '../../fuzz/arbitraries'
import { toASS, toSRT, toVTT } from '../exporters'
import { regroupWords } from '../regroup'
import type { Transcript } from '../types'

const opts = { numRuns: NUM_RUNS }
const norm = (s: string) => s.replace(/\s+/g, ' ').trim()
/** What a reader should get back: the text on one line, with `-->` defused by the exporter. */
const expected = (s: string) =>
  norm(
    s
      .split(/\r\n|\r|\n/)
      .map((l) => l.trim().replace(/-{2,}>/g, '->'))
      .join(' '),
  )

describe('fuzz: subtitle exporters', () => {
  it('SRT and VTT never let caption text forge or split cues', () => {
    fc.assert(
      fc.property(wordList(), (words) => {
        const tr: Transcript = { language: 'en', durationSec: 60, words }
        const pages = regroupWords(words, { language: 'en' })
        const srt = toSRT(pages)
        const vtt = toVTT(pages)
        // One cue per page in, one cue per page out (pages with no visible text are dropped by any reader).
        const visible = pages.filter((p) => expected(p.text) !== '')
        expect(srt.split('\n').filter((l) => l.includes('-->')).length).toBe(pages.length)
        expect(vtt.split('\n').filter((l) => l.includes('-->')).length).toBe(pages.length)
        // VTT escapes markup, so a reader gets the exact text back (the importer also drops ASS
        // `{\…}` override blocks, which have no escape in VTT).
        const back = parseCues(vtt)
        expect(back.map((c) => c.text)).toEqual(
          visible.map((p) => norm(expected(p.text).replace(/\{\\[^}]*\}/g, ''))).filter(Boolean),
        )
        // SRT carries text raw (players render its tags); a reader sees the same text it would render.
        expect(parseCues(srt).map((c) => c.text)).toEqual(
          visible.map((p) => norm(stripTags(expected(p.text)))).filter(Boolean),
        )
        expect(toVTT(tr, { wordTimestamps: true }).split('\n').filter((l) => l.includes(' --> ')).length).toBe(pages.length)
      }),
      opts,
    )
  })

  it('ASS output keeps one Dialogue line per page and no caption-authored override tags', () => {
    fc.assert(
      fc.property(wordList(), fc.constantFrom<'k' | 'kf' | 'none'>('k', 'kf', 'none'), (words, karaoke) => {
        const pages = regroupWords(words, { language: 'en' })
        const ass = toASS(pages, { karaoke })
        const lines = ass.split(/\r\n|\r|\n/)
        const events = lines.slice(lines.indexOf('[Events]') + 2).filter((l) => l !== '')
        expect(events.length).toBe(pages.length)
        for (const ev of events) {
          expect(ev.startsWith('Dialogue: 0,')).toBe(true)
          // Only the exporter's own {\k12} / {\kf12} blocks may appear.
          const body = ev.split(',').slice(9).join(',')
          expect(body.replace(/\{\\kf?\d+\}/g, '')).not.toMatch(/[{}]/)
        }
      }),
      opts,
    )
  })
})
