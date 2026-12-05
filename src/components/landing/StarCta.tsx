import { ArrowRight, GitFork, Star } from 'lucide-react'
import { getLocale, useT } from '../../i18n'
import { hrefOf, ROUTES, routeById } from '../../seo/routes'
import { GithubIcon, REPO_URL } from '../TopControls'

/**
 * "Built in the open" band with the GitHub star call to action. No live star count: the
 * Content-Security-Policy only allows our own origin and the model hub, and a number we cannot
 * fetch would have to be made up.
 */
export function StarCta() {
  const t = useT()
  const base = import.meta.env.BASE_URL
  const page = (id: string) => {
    const en = routeById(id)
    return hrefOf(ROUTES.find((r) => r.group === en.group && r.locale === getLocale()) ?? en, base)
  }
  return (
    <section id="open-source" className="relative z-10 mx-auto max-w-7xl scroll-mt-20 px-5 pb-24" aria-labelledby="star-title" data-testid="star-cta">
      <div className="relative grid gap-8 overflow-hidden rounded-[2rem] border border-line bg-surface p-6 sm:p-10 lg:grid-cols-[1.3fr_1fr] lg:items-center">
        <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 size-72 rounded-full bg-sun/20 blur-3xl" />
        <div className="relative">
          <p className="font-mono text-xs font-medium uppercase tracking-[0.18em] text-muted">{t('star.kicker')}</p>
          <h2 id="star-title" className="mt-3 font-display text-[clamp(1.9rem,4vw,2.8rem)] font-extrabold leading-[1.02] tracking-[-0.035em]">
            {t('star.title')}
          </h2>
          <p className="mt-4 max-w-xl leading-relaxed text-muted">{t('star.body')}</p>
        </div>
        <div className="relative flex flex-col gap-3 sm:flex-row lg:flex-col">
          <a
            href={REPO_URL}
            target="_blank"
            rel="noreferrer"
            data-testid="star-github"
            className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-fg px-6 text-[15px] font-semibold text-bg transition-transform hover:scale-[1.02] active:scale-[0.98]"
          >
            <Star className="size-4" aria-hidden /> {t('nav.github')}
          </a>
          <a
            href={`${REPO_URL}/fork`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-12 items-center justify-center gap-2 rounded-full border border-line px-6 text-[15px] font-medium transition-colors hover:border-fg/30"
          >
            <GitFork className="size-4" aria-hidden /> {t('star.fork')}
          </a>
          <div className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-sm lg:justify-start">
            <a href={page('roadmap')} className="inline-flex items-center gap-1 underline-offset-4 hover:underline">
              {t('footer.roadmap')} <ArrowRight className="size-3.5" aria-hidden />
            </a>
            <a href={page('changelog')} className="inline-flex items-center gap-1 underline-offset-4 hover:underline">
              {t('footer.changelog')} <ArrowRight className="size-3.5" aria-hidden />
            </a>
            <a href={`${REPO_URL}/blob/main/CONTRIBUTING.md`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline-offset-4 hover:underline">
              <GithubIcon className="size-3.5" /> {t('star.contribute')}
            </a>
          </div>
        </div>
      </div>
    </section>
  )
}
