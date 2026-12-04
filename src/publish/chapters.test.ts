import { describe, expect, it } from 'vitest'
import type { Word } from '../engine/types'
import { suggestMetadata, toHashtag } from '../ai/metadata'
import {
  buildChapters,
  buildDescription,
  chapterIssues,
  chapterList,
  chapterTitlePrompt,
  formatChapterTime,
  heuristicTitle,
  parseChapterTitle,
  parseSummary,
  toEdited,
} from './chapters'

/** Words for sentences spoken back to back (~0.4 s per word, a short pause between sentences). */
function speak(sentences: string[], opts: { start?: number; topicPause?: number[] } = {}): Word[] {
  const out: Word[] = []
  let t = opts.start ?? 0
  sentences.forEach((s, si) => {
    if (opts.topicPause?.includes(si)) t += 1.6
    for (const w of s.split(' ')) {
      out.push({ id: `w${out.length}`, text: w, start: t, end: t + 0.35 })
      t += 0.4
    }
    t += 0.3
  })
  return out
}

const COOKING = [
  'Today we cook the perfect pasta at home.',
  'Boil the pasta in plenty of salted water.',
  'Good pasta needs salted water and patience.',
  'Taste the pasta two minutes before the box says.',
  'Save a cup of pasta water for the sauce.',
  'The pasta water makes the sauce silky.',
]
const GARDEN = [
  'Now let us talk about the tomato garden.',
  'Tomato plants want sun for eight hours.',
  'Water the tomato roots early in the morning.',
  'Prune the tomato suckers every week.',
  'Healthy tomato plants give sweet fruit.',
  'Pick each tomato when it turns deep red.',
]
const MONEY = [
  'Finally the budget for groceries every month.',
  'Write the grocery budget on paper first.',
  'Compare grocery prices before you buy.',
  'A budget keeps grocery spending honest.',
  'Track the budget every Sunday night.',
  'That budget habit saves real money.',
]

describe('buildChapters', () => {
  const words = speak([...COOKING, ...GARDEN, ...MONEY], { topicPause: [6, 12] })
  const total = words.at(-1)!.end

  it('finds the topic changes, starts at 0:00 and keeps every chapter ≥ 10 s', () => {
    const chapters = buildChapters(words, [], { count: 3, introTitle: 'Intro' })
    expect(chapters).toHaveLength(3)
    expect(chapters[0]).toMatchObject({ start: 0, title: 'Intro' })
    const gardenStart = words.find((w) => w.text === 'Now')!.start
    const moneyStart = words.find((w) => w.text === 'Finally')!.start
    expect(Math.abs(chapters[1].start - gardenStart)).toBeLessThan(1)
    expect(Math.abs(chapters[2].start - moneyStart)).toBeLessThan(1)
    expect(chapterIssues(chapters, total)).toEqual([])
    expect(chapters[1].title.toLowerCase()).toContain('tomato')
    expect(chapters[2].title.toLowerCase()).toMatch(/budget|grocer/)
  })

  it('picks a sensible count by length and never breaks the 10 s rule', () => {
    const chapters = buildChapters(words, [])
    expect(chapters.length).toBeGreaterThanOrEqual(3)
    for (let i = 1; i < chapters.length; i++) expect(chapters[i].start - chapters[i - 1].start).toBeGreaterThanOrEqual(10)
    expect(total - chapters.at(-1)!.start).toBeGreaterThanOrEqual(10)
  })

  it('reports times on the edited timeline when parts are cut', () => {
    // Cut the first 8 s of the cooking topic.
    const duration = total + 1
    const kept = [{ start: 8, end: duration }]
    const live = words.filter((w) => w.start >= 8)
    const chapters = buildChapters(live, kept, { count: 3 })
    const gardenStart = words.find((w) => w.text === 'Now')!.start
    expect(chapters[0].start).toBe(0)
    expect(chapters[0].sourceStart).toBe(8)
    expect(Math.abs(chapters[1].start - (gardenStart - 8))).toBeLessThan(1)
    expect(chapters[1].sourceStart).toBeCloseTo(gardenStart, 1)
  })

  it('handles empty and very short transcripts', () => {
    expect(buildChapters([], [])).toEqual([])
    const short = buildChapters(speak(['Ask not what your country can do for you.']), [])
    expect(short).toHaveLength(1)
    expect(chapterIssues(short, 4)).toContain('tooFew')
  })

  it('understands Bengali and Hindi markers and keeps vowel signs in titles', () => {
    const bn = speak([
      'আজ আমরা রান্না শিখব।',
      'রান্না খুব সহজ কাজ।',
      'রান্না করতে ধৈর্য লাগে।',
      'রান্না শেষে খাবার পরিবেশন।',
      'এবার বাগানের কথা বলি।',
      'বাগানে রোজ জল দিতে হয়।',
      'বাগানে সূর্যের আলো চাই।',
      'বাগানের গাছ বড় হয়।',
    ])
    const chapters = buildChapters(bn, [], { count: 2, minLen: 5, spaced: true })
    expect(chapters).toHaveLength(2)
    expect(chapters[1].text.startsWith('এবার')).toBe(true)
    expect(chapters[1].title).toMatch(/বাগান/)
    const hi = heuristicTitle(speak(['अब बजट की बात करते हैं।', 'बजट हर महीने बनाइए।']))
    expect(hi).toContain('बजट')
  })
})

describe('time formatting and validation', () => {
  it('formats YouTube timestamps', () => {
    expect(formatChapterTime(0)).toBe('0:00')
    expect(formatChapterTime(75.9)).toBe('1:15')
    expect(formatChapterTime(600, 900)).toBe('10:00')
    expect(formatChapterTime(3725, 4000)).toBe('1:02:05')
    expect(formatChapterTime(65, 4000)).toBe('0:01:05')
  })

  it('flags what YouTube would reject', () => {
    expect(chapterIssues([{ start: 0 }, { start: 30 }, { start: 60 }], 90)).toEqual([])
    expect(chapterIssues([{ start: 0 }, { start: 30 }], 90)).toEqual(['tooFew'])
    expect(chapterIssues([{ start: 2 }, { start: 30 }, { start: 60 }], 90)).toEqual(['notZero'])
    expect(chapterIssues([{ start: 0 }, { start: 5 }, { start: 60 }], 90)).toEqual(['tooShort'])
  })

  it('maps times inside cuts to the next kept moment', () => {
    const kept = [
      { start: 0, end: 10 },
      { start: 20, end: 30 },
    ]
    expect(toEdited(5, kept)).toBe(5)
    expect(toEdited(15, kept)).toBe(10)
    expect(toEdited(25, kept)).toBe(15)
    expect(toEdited(35, kept)).toBeNull()
  })
})

describe('description', () => {
  it('has a summary, the chapter list with timestamps and topical hashtags', () => {
    const words = speak([...COOKING, ...GARDEN, ...MONEY])
    const chapters = buildChapters(words, [], { count: 3, introTitle: 'Intro' })
    const total = words.at(-1)!.end
    const d = buildDescription({ words, chapters, total, chaptersHeading: 'Chapters' })
    const [summary, list, tags] = d.split('\n\n')
    expect(summary.length).toBeGreaterThan(20)
    expect(list.split('\n')[0]).toBe('Chapters')
    expect(list).toContain('0:00 Intro')
    expect(list.split('\n')).toHaveLength(4)
    expect(tags).toMatch(/^#\w+/)
    expect(chapterList(chapters, total).split('\n')[1]).toMatch(/^\d:\d\d /)
    // An LLM summary replaces the heuristic one.
    expect(buildDescription({ words, chapters, total, chaptersHeading: 'Chapters', summary: 'A short summary of three topics.' }).startsWith('A short summary')).toBe(true)
  })

  it('keeps Bengali vowel signs in hashtags and key terms', () => {
    expect(toHashtag('বাংলা')).toBe('#বাংলা')
    expect(toHashtag('हिन्दी')).toBe('#हिन्दी')
    const words = speak(['বাংলা ক্যাপশন খুব সহজ।', 'বাংলা ক্যাপশন বিনামূল্যে।'])
    expect(suggestMetadata(words, { genericTags: [] }).hashtags).toContain('#ক্যাপশন')
  })
})

describe('local LLM output checks', () => {
  it('accepts short titles and rejects rambling', () => {
    expect(parseChapterTitle('Chapter title: "Growing tomatoes"')).toBe('Growing tomatoes')
    expect(parseChapterTitle('2. budget basics.')).toBe('Budget basics')
    expect(parseChapterTitle('Sure! Here is a title for the chapter of your video transcript')).toBeNull()
    expect(parseChapterTitle('')).toBeNull()
    expect(parseChapterTitle('one two three four five six seven eight nine ten')).toBeNull()
    expect(parseChapterTitle('Visit https://spam.example')).toBeNull()
    expect(chapterTitlePrompt('x'.repeat(5000))[1].content.length).toBeLessThan(800)
  })

  it('accepts plain short summaries only', () => {
    expect(parseSummary('Summary: We cook pasta, grow tomatoes and plan a grocery budget.')).toBe('We cook pasta, grow tomatoes and plan a grocery budget.')
    expect(parseSummary('Too short')).toBeNull()
    expect(parseSummary('Great video about pasta #pasta #food and more stuff here')).toBeNull()
    expect(parseSummary('x '.repeat(300))).toBeNull()
  })
})
