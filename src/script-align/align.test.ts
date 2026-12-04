import { describe, expect, it } from 'vitest'
import type { Word } from '../engine/types'
import { alignScript, alignTokens, tokenizeScript } from './align'
import { normalizeToken, phoneticKey, tokenKeys, tokenSimilarity } from './phonetic'

/** Timed words, 0.4 s each with a 0.1 s pause. */
function asr(text: string, opts: { gapAfter?: Record<number, number> } = {}): Word[] {
  let t = 0.5
  return text.split(/\s+/).map((w, i) => {
    const word = { id: `w${i}`, text: w, start: t, end: t + 0.4 }
    t += 0.5 + (opts.gapAfter?.[i] ?? 0)
    return word
  })
}
const texts = (ws: readonly { text: string }[]) => ws.map((w) => w.text).join(' ')

describe('normalizeToken / phoneticKey', () => {
  it('normalises case, punctuation, zero-width joiners and Unicode forms', () => {
    expect(normalizeToken('Hello,')).toBe('hello')
    expect(normalizeToken('কথা।')).toBe('কথা')
    // ZWNJ / ZWJ inside Bengali and Devanagari words are ignored.
    expect(normalizeToken('র‍্যাব')).toBe(normalizeToken('র্যাব'))
    // Precomposed nukta letters equal their decomposed form.
    expect(normalizeToken('\u095B')).toBe(normalizeToken('\u091C\u093C'))
    expect(normalizeToken('\u09DF')).toBe(normalizeToken('\u09AF\u09BC'))
  })

  it('gives Bengali, Devanagari and romanised spellings the same skeleton', () => {
    expect(phoneticKey('কথা')).toBe('KT')
    expect(phoneticKey('कथा')).toBe('KT')
    expect(phoneticKey('katha')).toBe('KT')
    expect(phoneticKey('भालो')).toBe(phoneticKey('bhalo'))
    expect(phoneticKey('আমি')).toBe(phoneticKey('ami'))
    // Anusvara vs half-na vs romanised nasal.
    expect(phoneticKey('हिंदी')).toBe(phoneticKey('हिन्दी'))
    expect(phoneticKey('hindi')).toBe(phoneticKey('हिंदी'))
    expect(phoneticKey('jayenge')).toBe(phoneticKey('जाएंगे'))
  })

  it('folds the vowel-sign slips Whisper makes in Bengali and Hindi', () => {
    // ি vs ী, ু vs ূ
    expect(phoneticKey('দিন')).toBe(phoneticKey('দীন'))
    expect(phoneticKey('पुरा')).toBe(phoneticKey('पूरा'))
    expect(tokenSimilarity(tokenKeys('দিন'), tokenKeys('দীন'))).toBeGreaterThanOrEqual(0.6)
  })

  it('scores unrelated words low and identical words 1', () => {
    expect(tokenSimilarity(tokenKeys('country'), tokenKeys('Country.'))).toBe(1)
    expect(tokenSimilarity(tokenKeys('banana'), tokenKeys('ship'))).toBeLessThan(0.4)
  })
})

describe('tokenizeScript', () => {
  it('splits on whitespace and glues stray punctuation to the previous word', () => {
    const t = tokenizeScript('Hello , world — again !\nNew line here')
    expect(t.map((x) => x.text)).toEqual(['Hello,', 'world —', 'again!', 'New', 'line', 'here'])
    expect(t.map((x) => x.lineStart)).toEqual([false, false, false, true, false, false])
  })

  it('keeps the Bengali/Hindi danda with its word', () => {
    expect(tokenizeScript('আমি ভালো আছি ।').map((x) => x.text)).toEqual(['আমি', 'ভালো', 'আছি।'])
    expect(tokenizeScript('मैं ठीक हूँ।').map((x) => x.text)).toEqual(['मैं', 'ठीक', 'हूँ।'])
  })

  it('segments scripts in languages written without spaces', () => {
    expect(tokenizeScript('你好世界', 'zh').length).toBeGreaterThan(1)
  })
})

describe('alignScript', () => {
  it('fixes substitutions: script spelling, ASR timing and ids', () => {
    const words = asr('and so my fellow american ask not what your countree can do')
    const res = alignScript(words, 'And so, my fellow Americans, ask not what your country can do')
    expect(texts(res.words)).toBe('And so, my fellow Americans, ask not what your country can do')
    expect(res.words.map((w) => w.id)).toEqual(words.map((w) => w.id))
    expect(res.words.map((w) => w.start)).toEqual(words.map((w) => w.start))
    expect(res.stats.matched).toBe(12)
    expect(res.stats.inserted + res.stats.adlibs).toBe(0)
    expect(res.stats.coverage).toBe(1)
    // Input untouched.
    expect(words[4].text).toBe('american')
  })

  it('keeps ad-libs that are not in the script and marks them', () => {
    const words = asr('so um basically we ship today you know')
    const res = alignScript(words, 'So we ship today')
    expect(texts(res.words)).toBe('So um basically we ship today you know')
    expect(res.words.filter((w) => w.script === 'adlib').map((w) => w.text)).toEqual(['um', 'basically', 'you', 'know'])
    expect(res.stats).toMatchObject({ matched: 4, adlibs: 4, inserted: 0 })
  })

  it('inserts script words Whisper dropped, timed into the pause and marked low', () => {
    const words = asr('we ship today', { gapAfter: { 1: 0.6 } })
    const res = alignScript(words, 'we ship it today')
    expect(texts(res.words)).toBe('we ship it today')
    const it_ = res.words[2]
    expect(it_.script).toBe('low')
    expect(it_.start).toBeGreaterThanOrEqual(words[1].end)
    expect(it_.end).toBeLessThanOrEqual(words[2].start)
    expect(res.stats.inserted).toBe(1)
    // New ids are unique.
    expect(new Set(res.words.map((w) => w.id)).size).toBe(res.words.length)
  })

  it('shares a neighbour span when there is no pause ("gonna" → "going to")', () => {
    const words: Word[] = [
      { id: 'a', text: "I'm", start: 0, end: 0.3 },
      { id: 'b', text: 'gonna', start: 0.3, end: 0.7 },
      { id: 'c', text: 'win', start: 0.7, end: 1 },
    ]
    const res = alignScript(words, "I'm going to win")
    expect(texts(res.words)).toBe("I'm going to win")
    for (let i = 1; i < res.words.length; i++) expect(res.words[i].start).toBeGreaterThanOrEqual(res.words[i - 1].end - 1e-9)
    expect(res.words.find((w) => w.text === 'to')?.script).toBe('low')
    expect(res.words.at(-1)!.start).toBe(0.7)
  })

  it('handles deletions: a script line that was never said is left out and steals no timing', () => {
    const words = asr('first point second point')
    const res = alignScript(words, 'First point. This bit was skipped entirely. Second point.')
    expect(texts(res.words)).toBe('First point. Second point.')
    expect(res.words.map((w) => w.start)).toEqual(words.map((w) => w.start))
    expect(res.words.map((w) => w.end)).toEqual(words.map((w) => w.end))
    expect(res.stats).toMatchObject({ skipped: 5, inserted: 0, matched: 4 })
    // skipRunsOf: 0 keeps every script word (squeezed in, marked low).
    const all = alignScript(words, 'First point. This bit was skipped entirely. Second point.', { skipRunsOf: 0 })
    expect(all.words.length).toBe(9)
    expect(all.words.filter((w) => w.script === 'low').length).toBeGreaterThanOrEqual(5)
    for (let i = 1; i < all.words.length; i++) expect(all.words[i].start).toBeGreaterThanOrEqual(all.words[i - 1].end - 1e-9)
  })

  it('aligns Bengali with matra and spelling slips', () => {
    // Whisper: দীন (long i), কথাটা → কথাটা, ভাল (no o-kar), missing danda.
    const words = asr('আজ আমি তোমাকে একটা ভাল কথা বলবো দীন শেষে')
    const res = alignScript(words, 'আজ আমি তোমাকে একটা ভালো কথা বলব, দিন শেষে।')
    expect(texts(res.words)).toBe('আজ আমি তোমাকে একটা ভালো কথা বলব, দিন শেষে।')
    expect(res.words.map((w) => w.id)).toEqual(words.map((w) => w.id))
    expect(res.stats.adlibs + res.stats.inserted).toBe(0)
  })

  it('aligns Hindi with nukta, chandrabindu and an ad-lib', () => {
    const words = asr('आज हम बाजार जाएंगे यार और फल लेंगे')
    const res = alignScript(words, 'आज हम बाज़ार जाएँगे और फल लेंगे।')
    expect(texts(res.words)).toBe('आज हम बाज़ार जाएँगे यार और फल लेंगे।')
    expect(res.words.find((w) => w.text === 'यार')?.script).toBe('adlib')
    expect(res.stats.matched).toBe(7)
  })

  it('matches a romanised (Hinglish) script against Devanagari ASR', () => {
    const words = asr('आज हम बाजार जाएंगे')
    const res = alignScript(words, 'aaj hum bazaar jayenge')
    expect(texts(res.words)).toBe('aaj hum bazaar jayenge')
    expect(res.words.map((w) => w.id)).toEqual(words.map((w) => w.id))
  })

  it('starts a caption at each script line when asked', () => {
    const words = asr('one two three four')
    const res = alignScript(words, 'one two\nthree four', { lineBreaks: true })
    expect(res.words.map((w) => w.brk ?? '')).toEqual(['', '', 'split', ''])
    expect(alignScript(words, 'one two\nthree four').words.every((w) => !w.brk)).toBe(true)
  })

  it('returns copies unchanged for an empty script', () => {
    const words = asr('hello world')
    const res = alignScript(words, '   ')
    expect(texts(res.words)).toBe('hello world')
    expect(res.stats.scriptTokens).toBe(0)
  })

  it('scales to long transcripts (banded DP)', () => {
    const vocab = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india', 'juliet']
    const script = Array.from({ length: 3000 }, (_, i) => `${vocab[i % 10]}${Math.floor(i / 10)}`)
    const spoken = script.filter((_, i) => i % 97 !== 5) // Whisper drops a few words
    const words = asr(spoken.join(' '))
    const t0 = performance.now()
    const res = alignScript(words, script.join(' '))
    expect(performance.now() - t0).toBeLessThan(15000)
    expect(res.words.length).toBe(3000)
    expect(texts(res.words)).toBe(script.join(' '))
    expect(res.stats.inserted).toBe(script.length - spoken.length)
  })

  it('alignTokens produces a full path covering both sequences', () => {
    const a = ['a', 'b', 'c'].map(tokenKeys)
    const b = ['a', 'x', 'c', 'd'].map(tokenKeys)
    const ops = alignTokens(a, b)
    expect(ops.filter((o) => o.kind !== 'D').length).toBe(3)
    expect(ops.filter((o) => o.kind !== 'I').length).toBe(4)
  })
})
