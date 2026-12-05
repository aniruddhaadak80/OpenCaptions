import type { ComponentType } from 'react'
import { ArrowRight, Code2, GraduationCap, Languages, Mic, Newspaper, Smartphone } from 'lucide-react'
import { getLocale, useT, type MessageKey } from '../../i18n'
import { hrefOf, ROUTES, routeById } from '../../seo/routes'
import { REPO_URL } from '../TopControls'
import { SectionHeading } from './CompareTable'

interface UseCase {
  n: 1 | 2 | 3 | 4 | 5 | 6
  icon: ComponentType<{ className?: string }>
  /** A route id on this site, or an absolute URL. */
  to: string
}

const CASES: UseCase[] = [
  { n: 1, icon: Smartphone, to: 'no-watermark' },
  { n: 2, icon: Mic, to: 'opusclip' },
  { n: 3, icon: Languages, to: 'bengali' },
  { n: 4, icon: GraduationCap, to: 'srt' },
  { n: 5, icon: Newspaper, to: 'privacy' },
  { n: 6, icon: Code2, to: `${REPO_URL}/blob/main/docs/CLI.md` },
]

/** Who OpenCaptions is for, each card linking to the page that shows how. */
export function UseCases() {
  const t = useT()
  const base = import.meta.env.BASE_URL
  const href = (to: string) => {
    if (to.startsWith('https://')) return to
    const en = routeById(to)
    // Hindi speakers get the Hindi / Hinglish guide on the language card.
    const pick = to === 'bengali' && getLocale() === 'hi' ? routeById('hindi') : en
    return hrefOf(ROUTES.find((r) => r.group === pick.group && r.locale === getLocale()) ?? pick, base)
  }
  return (
    <section id="use-cases" className="relative z-10 mx-auto max-w-7xl scroll-mt-20 px-5 pb-24" aria-labelledby="usecases-title">
      <SectionHeading id="usecases-title" kicker={t('usecases.kicker')} title={t('usecases.title')} lede={t('usecases.lede')} />
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" data-testid="use-cases">
        {CASES.map(({ n, icon: Icon, to }) => {
          const external = to.startsWith('https://')
          return (
            <li key={n}>
              <a
                href={href(to)}
                {...(external ? { target: '_blank', rel: 'noreferrer' } : {})}
                className="oc-lift group flex h-full flex-col gap-3 rounded-[var(--radius-card)] border border-line bg-surface p-5"
              >
                <span className="grid size-10 place-items-center rounded-xl bg-raised text-fg" aria-hidden>
                  <Icon className="size-5" />
                </span>
                <span className="font-display text-lg font-semibold">{t(`usecases.${n}.title` as MessageKey)}</span>
                <span className="text-sm leading-relaxed text-muted">{t(`usecases.${n}.body` as MessageKey)}</span>
                <span className="mt-auto inline-flex items-center gap-1.5 pt-1 text-sm font-medium">
                  {t(`usecases.${n}.cta` as MessageKey)}
                  <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" aria-hidden />
                </span>
              </a>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
