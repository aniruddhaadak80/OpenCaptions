import { Globe } from 'lucide-react'
import { useT } from '../../i18n'
import { SectionHeading, WordPop } from './Section'

/** Caption samples in each UI language, each tagged with its lang so shaping and fonts are right. */
const SAMPLES = [
  { lang: 'en', name: 'English', text: 'Make every word count', hi: 2, hue: 'from-[#1e1b4b] via-[#4c1d95] to-[#be185d]' },
  { lang: 'bn', name: 'বাংলা', text: 'প্রতিটি শব্দ গুরুত্বপূর্ণ', hi: 1, hue: 'from-[#052e16] via-[#065f46] to-[#0e7490]' },
  { lang: 'hi', name: 'हिन्दी', text: 'हर शब्द मायने रखता है', hi: 1, hue: 'from-[#431407] via-[#9a3412] to-[#be123c]' },
] as const

/** A few of the 99 languages Whisper recognises, written in their own scripts. */
const MORE = [
  ['es', 'Español'],
  ['pt', 'Português'],
  ['fr', 'Français'],
  ['de', 'Deutsch'],
  ['ja', '日本語'],
  ['ko', '한국어'],
  ['zh', '中文'],
  ['ar', 'العربية'],
  ['ru', 'Русский'],
  ['tr', 'Türkçe'],
  ['vi', 'Tiếng Việt'],
  ['id', 'Bahasa Indonesia'],
  ['ta', 'தமிழ்'],
  ['te', 'తెలుగు'],
  ['mr', 'मराठी'],
  ['ur', 'اردو'],
  ['gu', 'ગુજરાતી'],
  ['pa', 'ਪੰਜਾਬੀ'],
] as const

export function Languages() {
  const t = useT()
  return (
    <section id="languages" className="oc-section scroll-mt-20" aria-labelledby="languages-title">
      <SectionHeading id="languages-title" kicker={t('langs.kicker')} title={t('langs.title')} lede={t('langs.lede')} />
      <ul className="oc-reveal-stagger grid gap-4 md:grid-cols-3" data-testid="language-samples">
        {SAMPLES.map((s) => (
          <li key={s.lang} className="oc-lift overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface">
            <div className={`relative grid aspect-[16/10] place-items-center bg-gradient-to-br ${s.hue} px-6`}>
              <span aria-hidden className="absolute inset-0 bg-[radial-gradient(circle_at_50%_120%,rgb(0_0_0/0.55),transparent_60%)]" />
              <p
                lang={s.lang}
                className="relative text-center font-display text-[clamp(1.35rem,2.4vw,1.75rem)] font-extrabold leading-snug text-white [text-shadow:0_3px_0_rgb(0_0_0/0.6),0_0_24px_rgb(0_0_0/0.35)]"
              >
                <WordPop text={s.text} highlight={s.hi} />
              </p>
            </div>
            <div className="flex items-center justify-between gap-3 px-5 py-4">
              <span lang={s.lang} className="font-semibold">
                {s.name}
              </span>
              <span className="rounded-full bg-raised px-2.5 py-0.5 font-mono text-[11px] text-muted">{t('langs.uiAndCaptions')}</span>
            </div>
          </li>
        ))}
      </ul>
      <div className="oc-reveal mt-6 flex flex-wrap items-center gap-2">
        <span className="me-1 inline-flex items-center gap-2 text-sm font-medium text-muted">
          <Globe className="size-4" aria-hidden /> {t('langs.more')}
        </span>
        {MORE.map(([code, name]) => (
          <span key={code} lang={code} className="rounded-full border border-line bg-surface px-3 py-1 text-[13px] text-fg">
            {name}
          </span>
        ))}
        <span className="rounded-full bg-sun px-3 py-1 text-[13px] font-semibold text-ink">{t('langs.plus', { count: 99 - 3 - MORE.length })}</span>
      </div>
    </section>
  )
}
