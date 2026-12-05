import { describe, expect, it } from 'vitest'
import { toASS } from '../engine'
import { estimateWordTimes, guessLanguage, importTranscript, isCapCutDraft, parseAss, parseCapCut } from './parse'

const ASS_HEAD = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080

[V4+ Styles]
Format: Name, Fontname, Fontsize
Style: Default,Montserrat,80

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`

describe('ASS / SSA import', () => {
  it('reads dialogue lines with commas, \\N breaks and override tags', () => {
    const cues = parseAss(
      `${ASS_HEAD}Dialogue: 0,0:00:01.00,0:00:02.50,Default,,0,0,0,,{\\an8\\b1}Hello, world\\Nagain\nComment: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,ignored\n`,
    )
    expect(cues).toEqual([{ start: 1, end: 2.5, text: 'Hello, world again', words: undefined }])
  })

  it('takes exact word timings from karaoke tags', () => {
    const cues = parseAss(`${ASS_HEAD}Dialogue: 0,0:00:00.50,0:00:02.00,Default,,0,0,0,,{\\k20}{\\k40}Hel{\\k30}lo {\\kf50}there\n`)
    expect(cues[0].words).toEqual([
      { text: 'Hello', start: 0.7, end: 1.4 },
      { text: 'there', start: 1.4, end: 1.9 },
    ])
  })

  it('drops layered duplicates and honours a custom Format order', () => {
    const ass = `[Events]\nFormat: Start, End, Text\nDialogue: 0:00:00.00,0:00:01.00,one\nDialogue: 0:00:00.00,0:00:01.00,one\nDialogue: 0:00:01.00,0:00:02.00,two\n`
    expect(parseAss(ass).map((c) => c.text)).toEqual(['one', 'two'])
  })

  it('round-trips our own karaoke ASS export', () => {
    const words = [
      { id: 'a', text: 'আমি', start: 0.2, end: 0.6 },
      { id: 'b', text: 'ভালো', start: 0.7, end: 1.2 },
      { id: 'c', text: 'আছি', start: 1.3, end: 1.9 },
    ]
    const ass = toASS({ language: 'bn', words, durationSec: 3 })
    const t = importTranscript('export.ass', ass, 3)
    expect(t.language).toBe('bn')
    expect(t.words.map((w) => w.text)).toEqual(['আমি', 'ভালো', 'আছি'])
    t.words.forEach((w, i) => expect(w.start).toBeCloseTo(words[i].start, 1))
  })
})

describe('CapCut draft import', () => {
  const draft = {
    materials: {
      texts: [
        { id: 'm1', content: JSON.stringify({ text: 'Subscribe now', styles: [] }), words: { text: ['Subscribe', 'now'], start_time: [0, 600], end_time: [550, 1000] } },
        { id: 'm2', content: '<font id="" path=""><color=(1,1,1,1)><size=15>[नमस्ते दोस्तों]</size></color></font>' },
      ],
    },
    tracks: [
      { type: 'video', segments: [{ material_id: 'v', target_timerange: { start: 0, duration: 9e6 } }] },
      {
        type: 'text',
        segments: [
          { material_id: 'm2', target_timerange: { start: 3_000_000, duration: 2_000_000 } },
          { material_id: 'm1', target_timerange: { start: 1_000_000, duration: 1_000_000 } },
          { material_id: 'missing', target_timerange: { start: 0, duration: 1 } },
        ],
      },
    ],
  }

  it('detects drafts', () => {
    expect(isCapCutDraft(draft)).toBe(true)
    expect(isCapCutDraft({ transcript: { words: [] } })).toBe(false)
  })

  it('reads text clips with per-word times and rich-text content', () => {
    const cues = parseCapCut(draft)
    expect(cues.map((c) => c.text)).toEqual(['Subscribe now', 'नमस्ते दोस्तों'])
    expect(cues[0].words).toEqual([
      { text: 'Subscribe', start: 1, end: 1.55 },
      { text: 'now', start: 1.6, end: 2 },
    ])
    expect(cues[1]).toMatchObject({ start: 3, end: 5, words: undefined })
  })

  it('imports a draft as a transcript', () => {
    const t = importTranscript('draft_content.json', JSON.stringify(draft), 9)
    expect(t.words.map((w) => w.text)).toEqual(['Subscribe', 'now', 'नमस्ते', 'दोस्तों'])
    expect(t.durationSec).toBe(9)
    expect(() => importTranscript('x.json', '{"materials":{},"tracks":[]}', 1)).toThrow(/No captions/)
    expect(() => importTranscript('x.json', 'nope', 1)).toThrow(/not valid JSON/)
  })
})

describe('word timing estimation', () => {
  it('weights by graphemes and leaves a pause after punctuation', () => {
    const w = estimateWordTimes({ start: 0, end: 2, text: 'Hi, everyone here.' })
    expect(w).toHaveLength(3)
    expect(w[0].start).toBe(0)
    expect(w[2].end).toBe(2)
    expect(w[1].start).toBeGreaterThan(w[0].end) // pause after the comma
    expect(w[1].end - w[1].start).toBeGreaterThan(w[0].end - w[0].start)
  })

  it('counts a letter with its vowel sign as one character', () => {
    const [a, b] = estimateWordTimes({ start: 0, end: 1, text: 'কি ক' })
    expect(a.end - a.start).toBeCloseTo(b.end - b.start, 3)
    const [c, d] = estimateWordTimes({ start: 0, end: 1, text: 'কি কখ' })
    expect(c.end - c.start).toBeLessThan(d.end - d.start)
  })

  it('guesses the language from the script', () => {
    expect(guessLanguage('আমার সোনার বাংলা')).toBe('bn')
    expect(guessLanguage('यह हिंदी है')).toBe('hi')
    expect(guessLanguage('plain words')).toBe('en')
  })
})
