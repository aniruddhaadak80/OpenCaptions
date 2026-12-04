import { describe, expect, it } from 'vitest'
import { codeSwitchStats, detectScript, hasIndic, nativeWordsNeedingModel, romanizeRules, romanizeText, romanizeWord, splitPunct } from './translit'

/** Map each word of a sentence through the rules only (no common-word list). */
const rules = (s: string) => s.split(' ').map(romanizeRules).join(' ')

describe('Bengali → Banglish (rules)', () => {
  it.each([
    ['আমি তোমাকে ভালোবাসি', 'ami tomake bhalobasi'],
    ['আজকে একটা দরকার আছে', 'ajke ekta dorkar ache'],
    ['আমরা কলকাতা যাচ্ছি', 'amra kolkata jacchi'],
    ['সময় নতুন খবর', 'somoy notun khobor'],
    ['ও বলছে আমি দেখলাম', 'o bolche ami dekhlam'],
    ['পড়াশোনা করছি', 'porashona korchi'],
    ['সুন্দর দারুণ মানুষ', 'sundor darun manush'],
  ])('%s → %s', (bn, roman) => {
    expect(rules(bn)).toBe(roman)
  })

  it('keeps the final o of future / past verb endings', () => {
    expect(rules('করব যাব পারব দেখব')).toBe('korbo jabo parbo dekhbo')
    expect(rules('ছিল গেল করত')).toBe('chilo gelo korto')
    // ...but not on nouns
    expect(rules('জল কাল ভাত খুব উৎসব')).toBe('jol kal bhat khub utsob')
  })

  it('handles conjuncts: ya-phala, ba-phala, ksha, jña, cch, reph + ya', () => {
    expect(romanizeRules('ধন্যবাদ')).toBe('dhonnobad')
    expect(romanizeRules('বিদ্যা')).toBe('bidda')
    expect(romanizeRules('ব্যস্ত')).toBe('byosto')
    expect(romanizeRules('বিশ্ব')).toBe('bissho')
    expect(romanizeRules('স্বাধীন')).toBe('sadhin')
    expect(romanizeRules('পরীক্ষা')).toBe('porikkha')
    expect(romanizeRules('ক্ষমা')).toBe('khoma')
    expect(romanizeRules('জ্ঞান')).toBe('gyan')
    expect(romanizeRules('খাচ্ছে')).toBe('khacche')
    expect(romanizeRules('সূর্য')).toBe('surjo')
  })

  it('handles anusvara, candrabindu, khanda ta and য়', () => {
    expect(romanizeRules('বাংলাদেশ')).toBe('bangladesh')
    expect(romanizeRules('রং')).toBe('rong')
    expect(romanizeRules('চাঁদ')).toBe('chand')
    expect(romanizeRules('শরৎ')).toBe('shorot')
    expect(romanizeRules('হয়েছে')).toBe('hoyeche')
  })
})

describe('Hindi → Hinglish (rules)', () => {
  it.each([
    ['नमस्ते क्या कमल', 'namaste kya kamal'],
    ['समझना धड़कन समझदार', 'samajhna dhadkan samajhdar'],
    ['करना सरकार हमने', 'karna sarkar hamne'],
    ['ज़िंदगी दोस्त मित्र कृष्ण', 'zindagi dost mitra krishna'],
    ['मतलब लेकिन फिर दिल समय', 'matlab lekin phir dil samay'],
    ['वाला वो विचार देवता वक़्त', 'wala wo vichar devta waqt'],
    ['बहुत अच्छा कुछ है', 'bahut accha kuch hai'],
  ])('%s → %s', (hi, roman) => {
    expect(rules(hi)).toBe(roman)
  })

  it('doubles long vowels in short closed words', () => {
    expect(rules('काम नाम आप आज बात यार प्यार ठीक दूध')).toBe('kaam naam aap aaj baat yaar pyaar theek doodh')
    expect(rules('हूँ हाँ पाँच')).toBe('hoon haan paanch')
    expect(rules('जाना रहा')).toBe('jana raha')
  })

  it('adds the glide between vowels', () => {
    expect(rules('गए लिए गई नई भाई')).toBe('gaye liye gayi nayi bhai')
  })

  it('maps anusvara before labials to m', () => {
    expect(romanizeRules('संबंध')).toBe('sambandh')
    expect(romanizeRules('अंदर')).toBe('andar')
  })
})

describe('romanizeWord / romanizeText', () => {
  it('prefers the common-word list for everyday spellings', () => {
    expect(romanizeText('मैं ठीक हूँ, तुम कैसे हो?')).toBe('main theek hoon, tum kaise ho?')
    expect(romanizeText('यह नहीं है, वह है')).toBe('yeh nahi hai, woh hai')
    expect(romanizeText('আমি ভালো আছি। তুমি কেমন আছো?')).toBe('ami bhalo achi. tumi kemon acho?')
    expect(romanizeText('কী খবর দাদা')).toBe('ki khobor dada')
  })

  it('leaves English words alone in code-switched speech', () => {
    expect(romanizeText('यार ये video बहुत अच्छा है!')).toBe('yaar ye video bahut accha hai!')
    expect(romanizeText('আজকে meeting টা cancel হয়ে গেছে')).toBe('ajke meeting ta cancel hoye geche')
  })

  it('keeps punctuation and maps danda and native digits', () => {
    expect(romanizeWord('“ভালো”,')).toBe('“bhalo”,')
    expect(romanizeWord('है।')).toBe('hai.')
    expect(romanizeWord('২০২৬')).toBe('2026')
    expect(romanizeWord('२०२६')).toBe('2026')
    expect(splitPunct('(क्या?)')).toEqual(['(', 'क्या', '?)'])
  })

  it('applies the user dictionary first, by native or Roman key', () => {
    expect(romanizeWord('क्या?', { userDict: { 'क्या': 'kyaa' } })).toBe('kyaa?')
    expect(romanizeWord('ভালো', { userDict: { bhalo: 'valo' } })).toBe('valo')
    expect(romanizeWord('Bhai', { userDict: { bhai: 'bhaii' } })).toBe('bhaii')
  })

  it('uses model spellings for words the common list does not know', () => {
    expect(romanizeWord('পরীক্ষা', { model: { 'পরীক্ষা': 'pariksha' } })).toBe('pariksha')
    // common list still wins
    expect(romanizeWord('আমি', { model: { 'আমি': 'aami' } })).toBe('ami')
  })

  it('gives Hinglish-model output casual spellings only for Hindi transcripts', () => {
    expect(romanizeText('Vah lie aaya', { language: 'hi' })).toBe('Woh liye aaya')
    expect(romanizeText('Vah lie aaya', { language: 'en' })).toBe('Vah lie aaya')
  })

  it('handles NFC / NFD input alike', () => {
    expect(romanizeWord('क़'.normalize('NFD'))).toBe(romanizeWord('क़'.normalize('NFC')))
    expect(romanizeWord('বড়'.normalize('NFD'))).toBe('boro')
  })

  it('never throws on odd input', () => {
    for (const s of ['', '্', 'ি', '়', '\u200d', '।', 'ক্‌', '😀', 'a্b', 'ঃ', 'ँ']) expect(() => romanizeWord(s)).not.toThrow()
  })
})

describe('script detection', () => {
  it('detects scripts and code-switching', () => {
    expect(detectScript('ভালো')).toBe('bn')
    expect(detectScript('अच्छा')).toBe('hi')
    expect(detectScript('hello')).toBeNull()
    expect(hasIndic('ok है')).toBe(true)
    const s = codeSwitchStats('यार ये video बहुत अच्छा है'.split(' '))
    expect(s).toEqual({ indic: 5, latin: 1, script: 'hi' })
  })

  it('lists unique native words for the model, skipping common, user and Latin words', () => {
    const out = nativeWordsNeedingModel(['আমি পরীক্ষা দিচ্ছি', 'পরীক্ষা ok', 'আমার'], { 'আমার': 'amar' })
    expect(out).toEqual([
      { word: 'পরীক্ষা', lang: 'bn' },
      { word: 'দিচ্ছি', lang: 'bn' },
    ])
  })
})
