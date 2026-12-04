import type { ReactNode } from 'react'
import { ArrowRight, Check, ChevronRight, Lock, Monitor, Moon, Plus, Scale, Star, Sun, Infinity as InfinityIcon } from 'lucide-react'
import changelogMd from '../../CHANGELOG.md?raw'
import roadmapMd from '../../docs/ROADMAP.md?raw'
import { cycleTheme, useThemePref, type ThemePref } from '../app/theme'
import { Footer } from '../components/landing/Footer'
import { SectionHeading } from '../components/landing/CompareTable'
import { Logo, Wordmark } from '../components/Logo'
import { GithubIcon, REPO_URL } from '../components/TopControls'
import { IconButton } from '../components/ui'
import { useT, type MessageKey } from '../i18n'
import { cx } from '../lib/cx'
import { formatDate } from './format'
import type { LinkResolver } from './markdown'
import { MarkdownView } from './MarkdownView'
import { alternatesOf, hrefOf, ROUTES, routeById, type SeoLocale, type SeoRoute } from './routes'
import { ABOUT, COMPARE, COMPARE_SOURCES, PRIVACY, type ProsePage, type SiteLink } from './site/content'
import { parentOf, sitePageOf } from './site/routes'
import { CHECKED, VS_PAGES, vsPage, type Edge } from './site/vs'

const THEME_ICON = { dark: Moon, light: Sun, system: Monitor } as const
const LANGUAGE_NAMES: Record<SeoLocale, string> = { en: 'English', bn: 'বাংলা', hi: 'हिन्दी' }

/** A route in `locale` when translated, else the English one. */
function localized(id: string, locale: SeoLocale): SeoRoute {
  const en = routeById(id)
  return ROUTES.find((r) => r.group === en.group && r.locale === locale) ?? en
}

function homeFor(locale: SeoLocale): SeoRoute {
  return ROUTES.find((r) => r.kind === 'home' && r.locale === locale) ?? routeById('home')
}

/**
 * Company pages (compare hub, vs pages, changelog, roadmap, privacy, about). Rendered to static
 * HTML at build time and again in the browser, like the guide pages.
 */
export function SitePage({ route }: { route: SeoRoute }) {
  const kind = sitePageOf(route.id)
  const body =
    kind === 'compare' ? (
      <CompareHubBody route={route} />
    ) : kind === 'vs' ? (
      <VsBody route={route} />
    ) : kind === 'changelog' ? (
      <DocBody route={route} source={changelogMd} file="CHANGELOG.md" kicker="Changelog" h1="What’s new in OpenCaptions" lede="Every release and what changed, newest first. Unreleased work is merged to the main branch and goes live on the site as soon as it lands." />
    ) : kind === 'roadmap' ? (
      <DocBody route={route} source={roadmapMd} file="docs/ROADMAP.md" kicker="Roadmap" h1="What we are building next" lede="OpenCaptions is built in the open. This is the current plan, ranked by creator value and how well each idea works in a browser. Anyone can pick an item up." />
    ) : (
      <ProseBody route={route} page={(kind === 'privacy' ? PRIVACY : ABOUT)[route.locale]} />
    )
  return <SiteShell route={route}>{body}</SiteShell>
}

function SiteShell({ route, children }: { route: SeoRoute; children: ReactNode }) {
  const t = useT()
  const base = import.meta.env.BASE_URL
  const home = hrefOf(homeFor(route.locale), base)
  const translations = alternatesOf(route).filter((r) => r.id !== route.id)
  const parentId = parentOf(route.id)
  const parent = parentId ? localized(parentId, route.locale) : null
  return (
    <div className="relative min-h-dvh overflow-x-clip" data-testid="site-page" data-route={route.id}>
      <a
        href="#main"
        className="sr-only z-[90] rounded-full bg-sun px-4 py-2 font-medium text-ink focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
      >
        {t('nav.skip')}
      </a>
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[900px] overflow-hidden" aria-hidden>
        <div className="absolute -left-40 -top-40 size-[640px] rounded-full bg-sun/20 blur-[140px] dark:bg-sun/10" />
        <div className="absolute -right-40 top-40 size-[560px] rounded-full bg-rose/20 blur-[140px] dark:bg-rose/15" />
        <div className="oc-grain" />
      </div>

      <header className="sticky top-0 z-40 border-b border-line bg-bg/90 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center gap-2 px-4 py-3.5 sm:gap-3 sm:px-5">
          <a href={home} className="flex shrink-0 items-center gap-2.5" aria-label={`OpenCaptions, ${t('nav.home')}`}>
            <Logo size={32} />
            <Wordmark className="hidden text-xl min-[420px]:inline" />
          </a>
          <div className="ml-auto flex min-w-0 items-center gap-1 sm:gap-1.5">
            {translations.map((r) => (
              <a
                key={r.id}
                href={hrefOf(r, base)}
                hrefLang={r.locale}
                lang={r.locale}
                className="rounded-full px-2.5 py-1.5 text-sm text-muted transition-colors hover:bg-raised hover:text-fg"
                data-testid="site-translation"
              >
                <span className="sr-only">{t('seo.readIn')} </span>
                {LANGUAGE_NAMES[r.locale]}
              </a>
            ))}
            <ThemeButton />
            <a
              href={REPO_URL}
              target="_blank"
              rel="noreferrer"
              aria-label={t('nav.github')}
              title={t('nav.github')}
              className="inline-flex size-9 items-center justify-center rounded-full text-muted hover:bg-raised hover:text-fg"
            >
              <GithubIcon className="size-4" />
            </a>
            <a
              href={home}
              className="ml-1 hidden items-center gap-2 rounded-full bg-fg px-4 py-2 text-sm font-medium text-bg transition-transform hover:scale-[1.03] active:scale-[0.97] sm:inline-flex"
            >
              {t('seo.openApp')} <ArrowRight className="size-4" aria-hidden />
            </a>
          </div>
        </div>
      </header>

      <main id="main" tabIndex={-1} className="relative z-10 outline-none">
        <div className="mx-auto max-w-5xl px-5 pt-8 lg:pt-12">
          <nav aria-label={t('seo.breadcrumb')} className="mb-6 text-sm text-muted">
            <ol className="flex flex-wrap items-center gap-1.5">
              <li>
                <a href={home} className="underline-offset-4 hover:text-fg hover:underline">
                  OpenCaptions
                </a>
              </li>
              {parent && (
                <>
                  <li aria-hidden>
                    <ChevronRight className="size-3.5" />
                  </li>
                  <li>
                    <a href={hrefOf(parent, base)} className="underline-offset-4 hover:text-fg hover:underline">
                      {parent.name}
                    </a>
                  </li>
                </>
              )}
              <li aria-hidden>
                <ChevronRight className="size-3.5" />
              </li>
              <li>
                <span aria-current="page" className="text-fg">
                  {route.name}
                </span>
              </li>
            </ol>
          </nav>
        </div>
        {children}
        <SiteCta home={home} />
      </main>

      <Footer home={home} />
    </div>
  )
}

function Intro({ kicker, h1, lede, route }: { kicker: string; h1: string; lede: string; route: SeoRoute }) {
  const t = useT()
  return (
    <div className="mx-auto max-w-5xl px-5 pb-12">
      <p className="font-mono text-xs font-medium uppercase tracking-[0.18em] text-muted">
        {kicker} · <time dateTime={route.updated}>{t('seo.updated', { date: formatDate(route.updated, route.locale) })}</time>
      </p>
      <h1 className="mt-4 max-w-4xl font-display text-[clamp(2.3rem,6vw,4.25rem)] font-extrabold leading-[0.98] tracking-[-0.04em]">{h1}</h1>
      <p className="mt-5 max-w-2xl text-lg leading-relaxed text-muted">{lede}</p>
    </div>
  )
}

/** The three promises, shown on the compare hub and every vs page. */
function Pitch({ locale }: { locale: SeoLocale }) {
  const t = useT()
  const pillars = COMPARE[locale].pillars
  const icons = [InfinityIcon, Lock, Scale]
  return (
    <section className="mx-auto max-w-5xl px-5 pb-16" aria-labelledby="pitch-title">
      <h2 id="pitch-title" className="sr-only">
        {t('site.pitch')}
      </h2>
      <ul className="grid gap-4 sm:grid-cols-3" data-testid="site-pitch">
        {pillars.map((p, i) => {
          const Icon = icons[i]
          return (
            <li key={p.title} className="oc-lift rounded-[var(--radius-card)] border border-line bg-surface p-5">
              <span className="grid size-10 place-items-center rounded-2xl bg-sun text-ink" aria-hidden>
                <Icon className="size-5" />
              </span>
              <h3 className="mt-4 font-display text-lg font-semibold">{p.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">{p.body}</p>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function Sources({ sources, locale, label }: { sources: { label: string; url: string }[]; locale: SeoLocale; label?: string }) {
  const t = useT()
  return (
    <p className="mt-3 text-xs leading-relaxed text-muted" data-testid="site-sources">
      {label ?? t('seo.sources', { date: formatDate(CHECKED, locale) })}{' '}
      {sources.map((s, i) => (
        <span key={s.url}>
          {i > 0 && ', '}
          <a href={s.url} target="_blank" rel="noreferrer" className="underline underline-offset-4 hover:text-fg">
            {s.label}
          </a>
        </span>
      ))}
    </p>
  )
}

function CompareHubBody({ route }: { route: SeoRoute }) {
  const t = useT()
  const base = import.meta.env.BASE_URL
  const c = COMPARE[route.locale]
  return (
    <>
      <Intro kicker={c.kicker} h1={c.h1} lede={c.lede} route={route} />
      <Pitch locale={route.locale} />

      <section className="mx-auto max-w-5xl px-5 pb-16" aria-labelledby="hub-table-title">
        <SectionHeading id="hub-table-title" kicker={t('compare.kicker')} title={c.tableTitle} lede={c.tableLede} />
        <div className="oc-scroll overflow-x-auto rounded-[var(--radius-card)] border border-line bg-surface" tabIndex={0} role="region" aria-labelledby="hub-table-title">
          <table className="w-full min-w-[720px] text-left text-sm" data-testid="hub-table">
            <caption className="sr-only">{c.tableLede}</caption>
            <thead>
              <tr className="border-b border-line text-xs uppercase tracking-wider text-muted">
                <th scope="col" className="px-4 py-3.5 font-semibold">
                  {c.cols.tool}
                </th>
                <th scope="col" className="px-4 py-3.5 font-semibold">
                  {c.cols.price}
                </th>
                <th scope="col" className="px-4 py-3.5 font-semibold">
                  {c.cols.free}
                </th>
                <th scope="col" className="px-4 py-3.5 font-semibold">
                  {c.cols.video}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-line bg-sun/10">
                <th scope="row" className="px-4 py-3.5 align-top font-semibold">
                  OpenCaptions
                </th>
                <td className="px-4 py-3.5 align-top font-display text-base font-bold">{c.us.price}</td>
                <td className="px-4 py-3.5 align-top font-medium">{c.us.free}</td>
                <td className="px-4 py-3.5 align-top font-medium">{c.us.video}</td>
              </tr>
              {c.rows.map((r) => (
                <tr key={r.id} className="border-b border-line last:border-0">
                  <th scope="row" className="px-4 py-3.5 align-top font-medium">
                    <a href={hrefOf(routeById(r.id), base)} className="underline decoration-sun decoration-2 underline-offset-4 hover:decoration-fg">
                      {r.tool}
                    </a>
                  </th>
                  <td className="px-4 py-3.5 align-top text-muted">{r.price}</td>
                  <td className="px-4 py-3.5 align-top text-muted">{r.free}</td>
                  <td className="px-4 py-3.5 align-top text-muted">{r.video}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Sources sources={COMPARE_SOURCES} locale={route.locale} label={c.sourcesLabel} />
      </section>

      <section className="mx-auto max-w-5xl px-5 pb-16" aria-labelledby="hub-cards-title">
        <SectionHeading id="hub-cards-title" title={c.cardsTitle} />
        <ul className="grid gap-4 sm:grid-cols-2" data-testid="hub-cards">
          {VS_PAGES.map((v) => {
            const r = routeById(v.id)
            return (
              <li key={v.id}>
                <a
                  href={hrefOf(r, base)}
                  hrefLang={route.locale === 'en' ? undefined : 'en'}
                  className="oc-lift group flex h-full flex-col gap-3 rounded-[var(--radius-card)] border border-line bg-surface p-5"
                >
                  <span className="font-display text-xl font-semibold">{r.name}</span>
                  <span className="text-sm leading-relaxed text-muted" lang="en">
                    {v.verdict}
                  </span>
                  <span className="mt-auto inline-flex items-center gap-2 text-sm font-medium">
                    {c.cardCta}
                    {route.locale !== 'en' && <span className="text-xs text-muted">({c.inEnglish})</span>}
                    <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" aria-hidden />
                  </span>
                </a>
              </li>
            )
          })}
        </ul>
      </section>

      <Sections page={c} locale={route.locale} />
      <FaqList title={c.faqTitle} faq={c.faq} />
      <Related ids={['submagic', 'opusclip', 'captions-ai']} locale={route.locale} />
    </>
  )
}

const EDGE_LABEL: Record<Exclude<Edge, 'tie'>, MessageKey> = { us: 'site.edge.us', them: 'site.edge.them' }

function Cell({ text, best, label }: { text: string; best: boolean; label: string }) {
  return (
    <span className="inline-flex items-start gap-1.5">
      {best && <Check className="mt-0.5 size-4 shrink-0 text-ok" aria-hidden />}
      <span>
        {text}
        {best && <span className="sr-only"> ({label})</span>}
      </span>
    </span>
  )
}

function VsBody({ route }: { route: SeoRoute }) {
  const t = useT()
  const base = import.meta.env.BASE_URL
  const v = vsPage(route.id)
  const others = VS_PAGES.filter((o) => o.id !== v.id)
  return (
    <>
      <Intro kicker={v.kicker} h1={v.h1} lede={v.lede} route={route} />
      <section className="mx-auto max-w-5xl px-5 pb-12" aria-labelledby="verdict-title">
        <div className="rounded-[var(--radius-card)] border-2 border-sun/60 bg-sun/10 p-5 sm:p-6">
          <h2 id="verdict-title" className="font-mono text-xs font-semibold uppercase tracking-[0.18em]">
            {t('site.verdict')}
          </h2>
          <p className="mt-2 text-base leading-relaxed sm:text-lg" data-testid="vs-verdict">
            {v.verdict}
          </p>
        </div>
      </section>
      <Pitch locale={route.locale} />

      <section className="mx-auto max-w-5xl px-5 pb-16" aria-labelledby="vs-table-title">
        <SectionHeading id="vs-table-title" kicker={t('compare.kicker')} title={t('site.table', { name: v.them })} lede={t('site.tableLede', { date: formatDate(CHECKED, route.locale) })} />
        <div className="oc-scroll overflow-x-auto rounded-[var(--radius-card)] border border-line bg-surface" tabIndex={0} role="region" aria-labelledby="vs-table-title">
          <table className="w-full min-w-[680px] text-left text-sm" data-testid="vs-table">
            <caption className="sr-only">{t('compare.caption', { date: formatDate(CHECKED, route.locale) })}</caption>
            <thead>
              <tr className="border-b border-line text-xs uppercase tracking-wider text-muted">
                <th scope="col" className="w-1/4 px-4 py-3.5 font-semibold">
                  {t('compare.feature')}
                </th>
                <th scope="col" className="px-4 py-3.5 font-semibold normal-case tracking-normal text-fg">
                  {v.them}
                </th>
                <th scope="col" className="bg-sun/15 px-4 py-3.5 font-semibold normal-case tracking-normal text-fg">
                  OpenCaptions
                </th>
              </tr>
            </thead>
            <tbody>
              {v.rows.map((r) => (
                <tr key={r.label} className="border-b border-line last:border-0">
                  <th scope="row" className="px-4 py-3.5 align-top font-medium">
                    {r.label}
                  </th>
                  <td className={cx('px-4 py-3.5 align-top', r.edge === 'them' ? 'text-fg' : 'text-muted')}>
                    <Cell text={r.them} best={r.edge === 'them'} label={t(EDGE_LABEL.them, { name: v.them })} />
                  </td>
                  <td className="bg-sun/10 px-4 py-3.5 align-top font-medium">
                    <Cell text={r.us} best={r.edge === 'us'} label={t(EDGE_LABEL.us)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Sources sources={v.sources} locale={route.locale} />
      </section>

      <section className="mx-auto grid max-w-5xl gap-4 px-5 pb-16 md:grid-cols-2" aria-label={t('site.wins')}>
        <WinList title={t('site.theyWin', { name: v.them })} items={v.theyWin} />
        <WinList title={t('site.weWin')} items={v.weWin} highlight />
      </section>

      <section className="mx-auto max-w-5xl px-5 pb-16" aria-labelledby="switch-title">
        <SectionHeading id="switch-title" kicker={t('seo.steps')} title={t('site.switch', { name: v.them })} />
        <ol className="grid gap-4 sm:grid-cols-3">
          {v.switching.map((s, i) => (
            <li key={s} className="oc-lift relative flex gap-4 rounded-[var(--radius-card)] border border-line bg-surface p-5">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-sun font-display text-base font-bold text-ink" aria-hidden>
                {i + 1}
              </span>
              <p className="text-sm leading-relaxed">{s}</p>
            </li>
          ))}
        </ol>
      </section>

      <FaqList title={t('site.faqTitle', { name: v.them })} faq={v.faq} />

      <section className="mx-auto max-w-5xl px-5 pb-16" aria-labelledby="more-title">
        <SectionHeading id="more-title" title={t('site.more')} />
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[...(v.guide ? [routeById(v.guide)] : []), ...others.map((o) => routeById(o.id)), routeById('compare')].map((r) => (
            <li key={r.id}>
              <a href={hrefOf(r, base)} className="oc-lift group flex h-full items-center justify-between gap-3 rounded-[var(--radius-card)] border border-line bg-surface p-4 text-sm font-medium">
                {r.name}
                <ArrowRight className="size-4 shrink-0 text-muted transition-transform group-hover:translate-x-1" aria-hidden />
              </a>
            </li>
          ))}
        </ul>
      </section>
    </>
  )
}

function WinList({ title, items, highlight }: { title: string; items: string[]; highlight?: boolean }) {
  return (
    <div className={cx('rounded-[var(--radius-card)] border p-5 sm:p-6', highlight ? 'border-sun/60 bg-sun/10' : 'border-line bg-surface')}>
      <h2 className="font-display text-xl font-semibold">{title}</h2>
      <ul className="mt-3 space-y-2.5 text-sm leading-relaxed">
        {items.map((it) => (
          <li key={it} className="flex gap-2">
            <Check className={cx('mt-0.5 size-4 shrink-0', highlight ? 'text-ok' : 'text-muted')} aria-hidden />
            <span className={highlight ? undefined : 'text-muted'}>{it}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Sections({ page, locale }: { page: ProsePage; locale: SeoLocale }) {
  const base = import.meta.env.BASE_URL
  const linkHref = (l: SiteLink) => (l.to ? hrefOf(localized(l.to, locale), base) : l.href!)
  return (
    <div className="mx-auto max-w-3xl space-y-14 px-5 pb-16">
      {page.sections.map((s) => (
        <section key={s.id} id={s.id} className="scroll-mt-24" aria-labelledby={`${s.id}-title`}>
          <h2 id={`${s.id}-title`} className="font-display text-[clamp(1.6rem,3.2vw,2.2rem)] font-bold leading-[1.1] tracking-[-0.03em]">
            {s.title}
          </h2>
          {s.paras.map((p) => (
            <p key={p} className="mt-4 leading-relaxed text-muted">
              {p}
            </p>
          ))}
          {s.bullets && (
            <ul className="mt-4 space-y-2 leading-relaxed">
              {s.bullets.map((b) => (
                <li key={b} className="flex gap-2">
                  <Check className="mt-1 size-4 shrink-0 text-ok" aria-hidden />
                  {b}
                </li>
              ))}
            </ul>
          )}
          {s.links && (
            <ul className="mt-4 flex flex-wrap gap-2">
              {s.links.map((l) => (
                <li key={l.label}>
                  <a
                    href={linkHref(l)}
                    {...(l.href ? { target: '_blank', rel: 'noreferrer' } : {})}
                    className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3.5 py-1.5 text-sm transition-colors hover:border-fg/30"
                  >
                    {l.label} <ArrowRight className="size-3.5" aria-hidden />
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  )
}

function ProseBody({ route, page }: { route: SeoRoute; page: ProsePage }) {
  return (
    <>
      <Intro kicker={page.kicker} h1={page.h1} lede={page.lede} route={route} />
      <Sections page={page} locale={route.locale} />
      {page.faq && <FaqList title={page.faqTitle!} faq={page.faq} />}
    </>
  )
}

/** CHANGELOG.md / ROADMAP.md links: repo files go to GitHub, the changelog and roadmap stay on the site. */
function docResolver(file: string): LinkResolver {
  const base = import.meta.env.BASE_URL
  const dir = file.includes('/') ? file.slice(0, file.lastIndexOf('/') + 1) : ''
  const internal: Record<string, string> = { 'CHANGELOG.md': 'changelog', 'docs/ROADMAP.md': 'roadmap' }
  return (href) => {
    if (href.startsWith('#')) return { href, external: false }
    if (/^https?:\/\//.test(href)) return { href, external: true }
    if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return null
    const [path, hash = ''] = href.split('#')
    const resolved = new URL(path, `https://repo.invalid/${dir}`).pathname.slice(1)
    if (internal[resolved]) return { href: `${hrefOf(routeById(internal[resolved]), base)}${hash ? `#${hash}` : ''}`, external: false }
    return { href: `${REPO_URL}/blob/main/${resolved}${hash ? `#${hash}` : ''}`, external: true }
  }
}

function DocBody({ route, source, file, kicker, h1, lede }: { route: SeoRoute; source: string; file: string; kicker: string; h1: string; lede: string }) {
  const t = useT()
  return (
    <>
      <Intro kicker={kicker} h1={h1} lede={lede} route={route} />
      <div className="mx-auto max-w-3xl px-5 pb-16">
        <p className="mb-8 inline-flex flex-wrap items-center gap-2 rounded-full border border-line bg-surface px-4 py-2 text-xs text-muted">
          <GithubIcon className="size-3.5" />
          {t('site.docSource')}{' '}
          <a href={`${REPO_URL}/blob/main/${file}`} target="_blank" rel="noreferrer" className="font-mono text-fg underline underline-offset-4">
            {file}
          </a>
        </p>
        <MarkdownView source={source} resolveLink={docResolver(file)} />
      </div>
    </>
  )
}

function FaqList({ title, faq }: { title?: string; faq?: { q: string; a: string }[] }) {
  const t = useT()
  if (!faq?.length) return null
  return (
    <section className="mx-auto max-w-3xl px-5 pb-16" aria-labelledby="site-faq-title">
      <SectionHeading id="site-faq-title" kicker={t('faq.kicker')} title={title ?? t('faq.title')} />
      <div className="divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface" data-testid="site-faq">
        {faq.map((f) => (
          <details key={f.q} className="oc-faq group" name="oc-site-faq">
            <summary className="flex cursor-pointer items-center gap-4 px-5 py-4 text-left font-medium transition-colors hover:bg-raised/50">
              <span className="flex-1">{f.q}</span>
              <span className="oc-faq-chevron grid size-7 shrink-0 place-items-center rounded-full bg-raised text-muted transition-transform duration-300">
                <Plus className="size-4" aria-hidden />
              </span>
            </summary>
            <div className="oc-faq-body px-5 pb-5 text-sm leading-relaxed text-muted">{f.a}</div>
          </details>
        ))}
      </div>
    </section>
  )
}

function Related({ ids, locale }: { ids: string[]; locale: SeoLocale }) {
  const t = useT()
  const base = import.meta.env.BASE_URL
  return (
    <section className="mx-auto max-w-5xl px-5 pb-16" aria-labelledby="related-title">
      <SectionHeading id="related-title" title={t('seo.related')} />
      <ul className="grid gap-4 sm:grid-cols-3">
        {ids.map((id) => {
          const r = localized(id, locale)
          return (
            <li key={id}>
              <a href={hrefOf(r, base)} className="oc-lift group flex h-full flex-col justify-between gap-4 rounded-[var(--radius-card)] border border-line bg-surface p-5">
                <span className="font-semibold">{r.name}</span>
                <span className="text-sm text-muted">{r.ogTitle}</span>
                <ArrowRight className="size-4 text-muted transition-transform group-hover:translate-x-1" aria-hidden />
              </a>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function SiteCta({ home }: { home: string }) {
  const t = useT()
  return (
    <section className="mx-auto max-w-7xl px-5 pb-24 pt-4" aria-labelledby="site-cta-title">
      <div className="relative overflow-hidden rounded-[2rem] bg-[#0b0b12] px-6 py-14 text-center text-white sm:px-12">
        <div aria-hidden className="pointer-events-none absolute -left-20 -top-24 size-80 rounded-full bg-sun/25 blur-3xl" />
        <div aria-hidden className="pointer-events-none absolute -bottom-24 -right-16 size-80 rounded-full bg-rose/30 blur-3xl" />
        <h2 id="site-cta-title" className="relative font-display text-[clamp(2rem,5vw,3.25rem)] font-extrabold leading-[1] tracking-[-0.035em]">
          {t('cta.title')}
        </h2>
        <p className="relative mx-auto mt-4 max-w-lg text-white/80">{t('cta.body')}</p>
        <div className="relative mt-8 flex flex-wrap items-center justify-center gap-3">
          <a
            href={home}
            className="inline-flex h-12 items-center gap-2 rounded-full bg-sun px-6 text-[15px] font-semibold text-ink shadow-[var(--shadow-glow)] transition-transform hover:scale-[1.03] active:scale-[0.97]"
          >
            {t('seo.openApp')} <ArrowRight className="size-4" aria-hidden />
          </a>
          <a
            href={REPO_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-12 items-center gap-2 rounded-full border border-white/25 px-6 text-[15px] font-medium text-white transition-colors hover:bg-white/10"
          >
            <Star className="size-4" aria-hidden /> {t('nav.github')}
          </a>
        </div>
      </div>
    </section>
  )
}

function ThemeButton() {
  const t = useT()
  const pref = useThemePref()
  const Icon = THEME_ICON[pref]
  return (
    <IconButton label={`${t('nav.theme')}: ${t(`theme.${pref as ThemePref}` as MessageKey)}`} onClick={cycleTheme} data-testid="theme-toggle">
      <Icon className="size-4" />
    </IconButton>
  )
}
