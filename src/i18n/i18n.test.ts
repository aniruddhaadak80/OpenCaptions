import { afterEach, describe, expect, it } from 'vitest'
import { en, type Messages } from './en'
import { formatMessage, messageVariables, pluralBlocks } from './format'
import { PRESETS, searchStyles } from '../captions/presets'
import { dictionaries, formatNumber, getLocale, languageName, loaders, loadLocale, localeInfo, localizedLanguages, LOCALES, matchLocale, setLocale, styleTagline, t, type Locale } from './index'

afterEach(() => setLocale('en', { persist: false }))

/** Load every dictionary, eager or lazy, the way the app does. */
async function all(): Promise<[Locale, Partial<Messages>][]> {
  return Promise.all(LOCALES.map(async (l) => [l.id, await loadLocale(l.id)] as [Locale, Partial<Messages>]))
}

// Strings that are identical in every language: formats, units, product names.
const TECHNICAL = new Set<keyof Messages>([
  // The landing before/after demo shows a raw English transcript on purpose.
  'demo.beforeText',
  // On-device LLM: backend / licence names and the short "AI" badge.
  'llm.backend.webgpu',
  'llm.license',
  'llm.source.llm',
  // Engine name and the AI-dub disclosure stamped on exports stay as written.
  'dub.engine.mms',
  'dub.label',
  'agents.tab.cli',
  'export.format.mp4',
  'export.format.gif',
  'export.preset.social-30',
  'export.preset.social-30.d',
  'export.preset.social-60',
  'export.preset.social-60.d',
  'export.preset.landscape.d',
  'textedit.matches',
  'overlay.seconds',
  'censor.mode.asterisk',
  'broll.mode.pip',
  'editor.panel.ai',
  'editor.panel.broll',
  'broll.title',
])

// Short words that really are the same in these Latin-script languages (cognates, loanwords).
const COGNATES = new Set<keyof Messages>([
  'compare.no', 'compare.open', 'editor.emoji', 'editor.emojiAuto', 'editor.panel.style', 'editor.panel.format', 'editor.timeline',
  'hero.styleLabel', 'player.pause', 'format.zoom', 'export.encoder.auto', 'export.format', 'export.video', 'export.encoder',
  'nav.sections', 'faq.kicker', 'footer.styles', 'footer.faq', 'footer.legal', 'palette.group.actions', 'textedit.pauses',
  'styles.tab.styles', 'styles.tab.overlays', 'styles.cat.karaoke', 'styles.cat.neon', 'overlay.anim', 'overlay.look.banner',
  'brand.centre', 'brand.text', 'brand.font', 'audio.ab.original', 'broll.transition', 'broll.transition.zoom', 'editor.panel.audio',
  'ai.score.hook', 'dash.sort.name', 'theme.system', 'transcribe.model', 'ai.clip.projectName',
])

/** The script every non-Latin locale must actually use. */
const SCRIPT: Partial<Record<Locale, RegExp>> = {
  bn: /[\u0980-\u09FF]/,
  hi: /[\u0900-\u097F]/,
  mr: /[\u0900-\u097F]/,
  ta: /[\u0B80-\u0BFF]/,
  te: /[\u0C00-\u0C7F]/,
  gu: /[\u0A80-\u0AFF]/,
  ar: /[\u0600-\u06FF]/,
  ur: /[\u0600-\u06FF]/,
  ja: /[\u3040-\u30FF\u4E00-\u9FFF]/,
}

// Bengali counts with a classifier (৫টি শব্দ), so its nouns never change with the number.
const NUMBER_INVARIANT = new Set<Locale>(['bn'])

describe('i18n registry', () => {
  it('registers 15 UI languages with native names, tags and direction', () => {
    expect(LOCALES.map((l) => l.id)).toEqual(['en', 'bn', 'hi', 'es', 'pt-BR', 'fr', 'de', 'id', 'ar', 'ur', 'ta', 'te', 'mr', 'gu', 'ja'])
    expect(LOCALES.filter((l) => l.dir === 'rtl').map((l) => l.id)).toEqual(['ar', 'ur'])
    // The label is the language's own name (endonym), so people can find it from any UI language.
    for (const l of LOCALES.filter((x) => x.id !== 'en')) expect(l.label).not.toBe(l.english)
  })

  it('lazy-loads every language except English (Bengali and Hindi too, to keep them out of the main bundle)', async () => {
    expect(Object.keys(loaders).sort()).toEqual(LOCALES.map((l) => l.id).filter((id) => id !== 'en').sort())
    await setLocale('bn', { persist: false })
    expect(getLocale()).toBe('bn')
    expect(dictionaries.bn).toBeTruthy()
  })

  it('matches browser languages by tag, then by language', () => {
    expect(matchLocale(['pt-BR'])).toBe('pt-BR')
    expect(matchLocale(['pt-PT'])).toBe('pt-BR')
    expect(matchLocale(['es-419', 'en'])).toBe('es')
    expect(matchLocale(['zh-CN', 'ur-PK'])).toBe('ur')
    expect(matchLocale(['ja_JP'])).toBe('ja')
    expect(matchLocale(['xx', 'yy'])).toBeNull()
  })
})

// Newer feature strings still in English outside en / bn / hi (mirrors PendingKey in en.ts).
const DESIGN_V5_PENDING = new Set([
  'styles.tab.templates',
  'palette.templates',
  'palette.chapters',
  'palette.thumbnail',
  'palette.speakers',
  'ai.stage.speakers',
  'ai.stage.sync',
  'footer.live',
  'editor.panel.dub',
  'palette.dub',
  'style.tagline.beat-sync',
  'nav.themeMenu',
  'theme.midnight',
  'theme.sunset',
  'theme.ocean',
  'theme.contrast',
  'theme.system.d',
  'theme.dark.d',
  'theme.light.d',
  'theme.midnight.d',
  'theme.sunset.d',
  'theme.ocean.d',
  'theme.contrast.d',
  'styles.filter',
  'how.lede',
  'how.videoLabel',
  'cta.caption',
  'footer.languages',
  'footer.agents',
  'footer.cli',
  'footer.mcp',
  'compare.freeTier.proLocked',
  'dash.saveFile',
  'transcribe.chunk',
  'transcribe.eta',
  'transcribe.resumed',
  'transcribe.long',
  'export.streamed',
  'export.warn.title',
  'export.warn.4k60',
  'export.warn.memory',
  'export.warn.use30',
  'export.warn.anyway',
  'pwa.badge',
  'pwa.badgeReady',
  'pwa.badgeInstall',
  'pwa.install',
  'footer.compareTools',
  'footer.about',
  'footer.roadmap',
  'faq.8.q',
  'faq.8.a',
  'faq.9.q',
  'faq.9.a',
  'tour.back',
  'tour.replay',
])
const PENDING = (key: string) => key.startsWith('safe.') || key.startsWith('script.') || key.startsWith('roman.') || key.startsWith('transcribe.hinglish') || key === 'transcribe.model.hinglish' || key === 'palette.script' || key === 'palette.safeZones' || key === 'palette.autoPlace' || key === 'palette.roman' || DESIGN_V5_PENDING.has(key) || /^(langs|privacy|agents|dub|beat|live|speakers|templates|publish|tpl|projfile|restore|c2pa|llm|site|demo|usecases|star)\./.test(key)

describe('dictionaries', () => {
  it('every locale has every key, non-empty, with the same variables and complete plural rules', async () => {
    const problems: string[] = []
    for (const [id, dict] of await all()) {
      const info = localeInfo(id)
      const categories = new Intl.PluralRules(info.tag).resolvedOptions().pluralCategories
      for (const key of Object.keys(en) as (keyof Messages)[]) {
        const value = dict[key]
        if (!value && PENDING(key)) continue // pending translation, falls back to English
        if (!value || !value.trim()) {
          problems.push(`${id}: missing ${key}`)
          continue
        }
        if (messageVariables(value).join() !== messageVariables(en[key]).join()) problems.push(`${id}: ${key} variables ${messageVariables(value)} ≠ ${messageVariables(en[key])}`)
        for (const block of pluralBlocks(en[key])) {
          const mine = pluralBlocks(value).find((b) => b.variable === block.variable)
          if (!mine) {
            if (categories.length > 1 && !NUMBER_INVARIANT.has(id)) problems.push(`${id}: ${key} needs plural forms for {${block.variable}}`)
            continue
          }
          for (const c of categories) if (!mine.branches.has(c)) problems.push(`${id}: ${key} lacks plural "${c}"`)
          for (const c of mine.branches.keys()) if (!c.startsWith('=') && !categories.includes(c as Intl.LDMLPluralRule)) problems.push(`${id}: ${key} has plural "${c}", not used by ${info.tag}`)
        }
      }
      for (const key of Object.keys(dict)) if (!(key in en)) problems.push(`${id}: unknown key ${key}`)
    }
    expect(problems).toEqual([])
  })

  it('has no English left over', async () => {
    const leftovers: string[] = []
    for (const [id, dict] of await all()) {
      if (id === 'en') continue
      const script = SCRIPT[id]
      for (const key of Object.keys(en) as (keyof Messages)[]) {
        const value = dict[key] ?? ''
        if (TECHNICAL.has(key) || (!value && PENDING(key))) continue
        if (script) {
          if (!script.test(value)) leftovers.push(`${id}:${key} "${value}"`)
        } else if (value === en[key] && !COGNATES.has(key)) {
          leftovers.push(`${id}:${key} "${value}"`)
        }
      }
    }
    expect(leftovers).toEqual([])
  })
})

describe('caption style descriptions', () => {
  it('every built-in style has an English key that matches its preset tagline', () => {
    for (const s of PRESETS) expect(en[`style.tagline.${s.id}` as keyof Messages], s.id).toBe(s.tagline)
    const keys = Object.keys(en).filter((k) => k.startsWith('style.tagline.'))
    expect(keys.sort()).toEqual(PRESETS.map((s) => `style.tagline.${s.id}`).sort())
  })

  it('shows the description in the UI language and keeps custom text for custom styles', async () => {
    await setLocale('ja', { persist: false })
    const neon = PRESETS.find((s) => s.id === 'neon')!
    expect(styleTagline(neon)).toMatch(/[\u3040-\u30FF\u4E00-\u9FFF]/)
    expect(styleTagline({ id: 'my-own', tagline: 'Mine' })).toBe('Mine')
    await setLocale('es', { persist: false })
    expect(searchStyles(PRESETS, 'letrero', { describe: styleTagline }).map((s) => s.id)).toContain('neon-tube')
    expect(searchStyles(PRESETS, 'letrero').map((s) => s.id)).toEqual([])
  })
})

describe('formatting', () => {
  it('applies CLDR plural rules', () => {
    const msg = en['editor.words']
    expect(formatMessage(msg, { count: 1 }, 'en')).toBe('1 word')
    expect(formatMessage(msg, { count: 12345 }, 'en')).toBe('12,345 words')
    const ar = '{n, plural, zero {صفر} one {واحدة} two {اثنتان} few {# قليلة} many {# كثيرة} other {# أخرى}}'
    expect([0, 1, 2, 3, 11, 100].map((n) => formatMessage(ar, { n }, 'ar'))).toEqual(['صفر', 'واحدة', 'اثنتان', '3 قليلة', '11 كثيرة', '100 أخرى'])
    expect(formatMessage('{n, plural, =0 {none} one {# item} other {# items}}', { n: 0 }, 'en')).toBe('none')
  })

  it('formats numbers with the locale’s digits and separators, but not short ones', () => {
    expect(formatMessage('{n} MB', { n: 1080 }, 'en')).toBe('1080 MB')
    expect(formatMessage('{n} MB', { n: 1234567 }, 'de')).toBe('1.234.567 MB')
    expect(formatMessage('{n}', { n: 4.25 }, 'fr')).toBe('4,25')
    expect(formatMessage('{n}', { n: 42 }, 'mr')).toBe('४२')
    expect(formatMessage('{n}', { n: '42' }, 'mr')).toBe('42') // strings pass through untouched
  })

  it('keeps unknown placeholders visible instead of dropping them', () => {
    expect(formatMessage('Hi {name}', {}, 'en')).toBe('Hi {name}')
  })

  it('switches language, <html lang dir> and Intl output together', async () => {
    await setLocale('ar', { persist: false })
    expect(getLocale()).toBe('ar')
    expect(document.documentElement.dir).toBe('rtl')
    expect(document.documentElement.lang).toBe('ar')
    expect(t('nav.language')).toBe('اللغة')
    expect(t('editor.words', { count: 2 })).toBe('كلمتان')
    await setLocale('pt-BR', { persist: false })
    expect(document.documentElement.dir).toBe('ltr')
    expect(document.documentElement.lang).toBe('pt-BR')
    expect(t('editor.words', { count: 1 })).toBe('1 palavra')
    expect(formatNumber(1234.5)).toBe('1.234,5')
    expect(dictionaries['pt-BR']).toBeTruthy()
  })

  it('remembers the chosen language', async () => {
    await setLocale('ta')
    expect(localStorage.getItem('oc:locale')).toBe('ta')
    localStorage.removeItem('oc:locale')
  })

  it('names Whisper languages in the UI language, sorted for that language', async () => {
    await setLocale('es', { persist: false })
    expect(languageName('de')).toBe('Alemán')
    const list = localizedLanguages([
      { code: 'en', name: 'English' },
      { code: 'de', name: 'German' },
      { code: 'jw', name: 'Javanese' },
    ])
    expect(list.map((l) => l.name)).toEqual(['Alemán', 'Inglés', 'Javanés'])
    await setLocale('ja', { persist: false })
    expect(languageName('bn')).toBe('ベンガル語')
  })
})
