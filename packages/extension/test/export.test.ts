import { describe, expect, it } from 'vitest'
import { capturedToSrt, cuesToSrt, exportFileName, mergeCues } from '../src/shared/export'

const w = (text: string, start: number, end: number, i: number) => ({ id: `l${i}`, text, start, end })

describe('SRT export', () => {
  it('groups captured words into subtitle cues', () => {
    const words = ['আমি', 'আজ', 'বাজারে', 'যাব।', 'তুমি', 'কি', 'আসবে?'].map((t, i) => w(t, i * 0.5, i * 0.5 + 0.4, i))
    const srt = capturedToSrt(words, 'bn')
    expect(srt).toBe('1\n00:00:00,000 --> 00:00:01,900\nআমি আজ বাজারে যাব।\n\n2\n00:00:02,000 --> 00:00:03,400\nতুমি কি আসবে?\n')
  })
  it('is empty with no words', () => {
    expect(capturedToSrt([], 'en')).toBe('')
  })
  it('writes translated cues sorted and without overlaps', () => {
    const srt = cuesToSrt([
      { start: 2, end: 5, text: 'Will you come?' },
      { start: 0, end: 2.5, text: 'I will go to the market today.' },
      { start: 6, end: 7, text: '   ' },
    ])
    expect(srt).toBe('1\n00:00:00,000 --> 00:00:02,000\nI will go to the market today.\n\n2\n00:00:02,000 --> 00:00:05,000\nWill you come?\n')
  })
  it('merges cue reports by start time', () => {
    const a = mergeCues([{ start: 1, end: 2, text: 'old' }], [{ start: 1, end: 2, text: 'new' }, { start: 0, end: 1, text: 'first' }])
    expect(a.map((c) => c.text)).toEqual(['first', 'new'])
    expect(mergeCues([], Array.from({ length: 10 }, (_, i) => ({ start: i, end: i + 1, text: 'x' })), 4).map((c) => c.start)).toEqual([6, 7, 8, 9])
  })
  it('names files from the tab title safely', () => {
    const d = new Date('2026-12-04T10:00:00Z')
    expect(exportFileName('Lecture 3: <Graphs>/Trees | YouTube', '.bn', d)).toBe('OpenCaptions - Lecture 3 Graphs Trees YouTube - 2026-12-04.bn.srt')
    expect(exportFileName(undefined, '', d)).toBe('OpenCaptions - 2026-12-04.srt')
  })
})
