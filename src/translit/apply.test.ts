import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyScript, applyScriptToCues, DEFAULT_SCRIPT, scriptSettingsOf } from './index'
import { clearDict, DICT_STORAGE_KEY, getDict, removeSpelling, resetDictForTests, sanitizeDict, setSpelling, MAX_DICT_ENTRIES } from './dictionary'
import { createProject } from '../state/project'
import { censoredCaptionWords, exportSubtitles } from '../export'
import type { EditorWord } from '../timeline/edit'

const media = { name: 'v.mp4', type: 'video/mp4', size: 1, width: 1080, height: 1920, duration: 6 }

/** "আমি তোমাকে ভালোবাসি, কেমন আছো?" with word timings. */
function banglaWords(): EditorWord[] {
  return ['আমি', 'তোমাকে', 'ভালোবাসি,', 'কেমন', 'আছো?'].map((text, i) => ({ id: `w${i}`, text, start: i, end: i + 0.8 }))
}

function hindiWords(): EditorWord[] {
  return ['यार', 'ये', 'video', 'बहुत', 'अच्छा', 'है!'].map((text, i) => ({ id: `h${i}`, text, start: i * 0.5, end: i * 0.5 + 0.4, confidence: 0.9 }))
}

beforeEach(() => {
  localStorage.removeItem(DICT_STORAGE_KEY)
  resetDictForTests()
})
afterEach(() => clearDict())

describe('applyScript', () => {
  it('maps words 1:1 keeping ids, timing and flags', () => {
    const words = hindiWords().map((w, i) => (i === 1 ? { ...w, isFiller: true } : w))
    const out = applyScript(words, { settings: { mode: 'roman', ai: false }, userDict: {}, language: 'hi' })
    expect(out.map((w) => w.text)).toEqual(['yaar', 'ye', 'video', 'bahut', 'accha', 'hai!'])
    expect(out.map(({ id, start, end }) => ({ id, start, end }))).toEqual(words.map(({ id, start, end }) => ({ id, start, end })))
    expect(out[1].isFiller).toBe(true)
    expect(out[0].confidence).toBe(0.9)
    expect(out[2]).toBe(words[2]) // unchanged words are reused
  })

  it('returns the words untouched in native mode', () => {
    const words = banglaWords()
    expect(applyScript(words, { settings: DEFAULT_SCRIPT, userDict: {} })).toBe(words)
  })

  it('only uses model spellings when AI spelling is on', () => {
    const words: EditorWord[] = [{ id: 'a', text: 'পরীক্ষা', start: 0, end: 1 }]
    const model = { 'পরীক্ষা': 'pariksha' }
    expect(applyScript(words, { settings: { mode: 'roman', ai: false, model }, userDict: {} })[0].text).toBe('porikkha')
    expect(applyScript(words, { settings: { mode: 'roman', ai: true, model }, userDict: {} })[0].text).toBe('pariksha')
  })

  it('romanizes bilingual cues', () => {
    const cues = [{ start: 0, end: 2, text: 'आप कैसे हैं?' }]
    expect(applyScriptToCues(cues, { settings: { mode: 'roman', ai: false }, userDict: {} })?.[0].text).toBe('aap kaise hain?')
    expect(applyScriptToCues(cues, { settings: DEFAULT_SCRIPT, userDict: {} })).toBe(cues)
    expect(applyScriptToCues(undefined, { settings: { mode: 'roman', ai: false }, userDict: {} })).toBeUndefined()
  })

  it('reads settings defensively', () => {
    expect(scriptSettingsOf({})).toEqual({ mode: 'native', ai: false, model: undefined })
    expect(scriptSettingsOf({ captionScript: { mode: 'bogus' as never, ai: 1 as never } })).toEqual({ mode: 'native', ai: true, model: undefined })
  })
})

describe('spelling dictionary', () => {
  it('persists, normalises and removes entries', () => {
    expect(setSpelling(' ভালো, ', '  valo ')).toBe(true)
    expect(setSpelling('Kya', 'kyaa')).toBe(true)
    expect(getDict()).toEqual({ 'ভালো': 'valo', kya: 'kyaa' })
    expect(JSON.parse(localStorage.getItem(DICT_STORAGE_KEY)!)).toEqual({ 'ভালো': 'valo', kya: 'kyaa' })
    resetDictForTests()
    expect(getDict()).toEqual({ 'ভালো': 'valo', kya: 'kyaa' })
    removeSpelling('KYA')
    expect(getDict()).toEqual({ 'ভালো': 'valo' })
  })

  it('rejects empty and oversized input', () => {
    expect(setSpelling('', 'x')).toBe(false)
    expect(setSpelling('x', '   ')).toBe(false)
    expect(setSpelling('x'.repeat(65), 'y')).toBe(false)
    expect(setSpelling('y', 'z'.repeat(65))).toBe(false)
  })

  it('sanitises stored data without touching Object.prototype', () => {
    const raw = JSON.parse('{"__proto__": "evil", "ok": "fine", "n": 5, "": "x", "a b": "c"}')
    const out = sanitizeDict(raw)
    // Keys are trimmed of punctuation ("_" included), so "__proto__" can't even be a key.
    expect(Object.hasOwn(out, '__proto__')).toBe(false)
    expect(out.proto).toBe('evil')
    expect(({} as Record<string, unknown>).evil).toBeUndefined()
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype)
    expect(out.ok).toBe('fine')
    expect(Object.hasOwn(out, 'n')).toBe(false)
    expect(sanitizeDict([1, 2])).toEqual({})
    expect(sanitizeDict(null)).toEqual({})
    const many = Object.fromEntries(Array.from({ length: MAX_DICT_ENTRIES + 50 }, (_, i) => [`w${i}`, 'x']))
    expect(Object.keys(sanitizeDict(many))).toHaveLength(MAX_DICT_ENTRIES)
  })

  it('survives corrupt storage', () => {
    localStorage.setItem(DICT_STORAGE_KEY, '{not json')
    resetDictForTests()
    expect(getDict()).toEqual({})
  })
})

describe('export with Roman script', () => {
  function project(roman: boolean) {
    const p = createProject(media)
    return { ...p, language: 'bn', words: banglaWords(), captionScript: { mode: roman ? 'roman' : 'native', ai: false } as const }
  }

  it('SRT, VTT, JSON and ASS carry the Roman text with the original timing', () => {
    const p = project(true)
    const srt = exportSubtitles(p, 'srt').text
    expect(srt).toContain('ami tomake')
    expect(srt).toContain('bhalobasi, kemon')
    expect(srt).toContain('00:00:00,000 -->')
    expect(srt).not.toMatch(/[\u0980-\u09ff]/)
    const vtt = exportSubtitles(p, 'vtt').text
    expect(vtt).toContain('kemon')
    expect(vtt).not.toMatch(/[\u0980-\u09ff]/)
    const json = JSON.parse(exportSubtitles(p, 'json').text) as { transcript: { words: { text: string; start: number }[] } }
    expect(json.transcript.words.map((w) => w.text)).toEqual(['ami', 'tomake', 'bhalobasi,', 'kemon', 'acho?'])
    expect(json.transcript.words.map((w) => w.start)).toEqual([0, 1, 2, 3, 4])
    const ass = exportSubtitles(p, 'ass').text
    expect(ass).toContain('BHALOBASI') // the default style is upper-case, which Roman script now allows
    expect(ass).not.toMatch(/[\u0980-\u09ff]/)
  })

  it('native mode exports the original script', () => {
    expect(exportSubtitles(project(false), 'srt').text).toContain('আমি তোমাকে')
  })

  it('applies the user dictionary to exports', () => {
    setSpelling('ভালোবাসি', 'valobashi')
    expect(exportSubtitles(project(true), 'srt').text).toContain('valobashi,')
  })

  it('masks censored words after transliteration', () => {
    const p = { ...createProject(media), language: 'hi', words: [{ id: 'a', text: 'यह', start: 0, end: 1 }, { id: 'b', text: 'shit', start: 1, end: 2 }] as EditorWord[], captionScript: { mode: 'roman' as const, ai: false }, censor: { enabled: true, mode: 'asterisk' as const, overrides: {} } }
    const out = censoredCaptionWords(p, [])
    expect(out.map((w) => w.text)).toEqual(['yeh', 's**t'])
  })
})
