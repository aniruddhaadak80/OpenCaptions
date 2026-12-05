import { lazy, memo, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, Check, FolderOpen, History, Loader2, Play, Upload } from 'lucide-react'
import type { ProjectBundle } from '../app/project-file'
import { clearSessionMark, readSessionMark, type SessionMark } from '../app/session'
import { listProjects } from '../state/persist'
import { friendlyErrorKey, isLikelyVideo, LARGE_FILE_BYTES } from '../app/errors'
import { useT } from '../i18n'
import { formatBytes } from '../lib/media'
import { Logo, Wordmark } from './Logo'
import { REPO_URL, TopControls, GithubIcon } from './TopControls'
import { Button } from './ui'
import { cx } from '../lib/cx'
import { afterSettle } from '../lib/after-settle'
import { releaseIslands, whenNear } from '../lib/hydrate-near'
import { COMPETITORS } from './landing/pricing'
import { WordPop } from './landing/Section'
import { NAV_SECTIONS } from './landing/nav'
import { OfflineBadge } from './landing/OfflineBadge'

// Everything below the first screen, and the hero's canvas demo (which pulls in the caption
// renderer), is its own chunk behind a Suspense boundary. The prerendered HTML already shows all
// of it; React hydrates the first screen first and each section once it comes near the viewport
// (whenNear), so a phone is never blocked adopting the whole page at once (mobile TBT).
const HeroDemo = lazy(() => import('./landing/HeroDemo').then((m) => ({ default: m.HeroDemo })))
const BeforeAfter = memo(lazy(() => whenNear('before-after').then(() => import('./landing/BeforeAfter')).then((m) => ({ default: m.BeforeAfter }))))
const UseCases = memo(lazy(() => whenNear('use-cases').then(() => import('./landing/UseCases')).then((m) => ({ default: m.UseCases }))))
const StarCta = memo(lazy(() => whenNear('star').then(() => import('./landing/StarCta')).then((m) => ({ default: m.StarCta }))))
const Dashboard = memo(lazy(() => whenNear('demo').then(() => import('./landing/Dashboard')).then((m) => ({ default: m.Dashboard }))))
const FeatureGrid = memo(lazy(() => whenNear('features').then(() => import('./landing/FeatureGrid')).then((m) => ({ default: m.FeatureGrid }))))
const HowItWorks = memo(lazy(() => whenNear('how').then(() => import('./landing/HowItWorks')).then((m) => ({ default: m.HowItWorks }))))
const StylesShowcase = memo(lazy(() => whenNear('styles').then(() => import('./landing/StylesShowcase')).then((m) => ({ default: m.StylesShowcase }))))
const Languages = memo(lazy(() => whenNear('languages').then(() => import('./landing/Languages')).then((m) => ({ default: m.Languages }))))
const Privacy = memo(lazy(() => whenNear('privacy').then(() => import('./landing/Privacy')).then((m) => ({ default: m.Privacy }))))
const CompareTable = memo(lazy(() => whenNear('compare').then(() => import('./landing/CompareTable')).then((m) => ({ default: m.CompareTable }))))
const Agents = memo(lazy(() => whenNear('agents').then(() => import('./landing/Agents')).then((m) => ({ default: m.Agents }))))
const Faq = memo(lazy(() => whenNear('faq').then(() => import('./landing/Faq')).then((m) => ({ default: m.Faq }))))
const Footer = memo(lazy(() => whenNear('footer').then(() => import('./landing/Footer')).then((m) => ({ default: m.Footer }))))

// Opening a video or a project loads the editor's actions on demand: the landing never needs them
// to paint.
const actions = () => import('../app/actions')
const projectFile = () => import('../app/project-file')

function focusDrop() {
  window.scrollTo({ top: 0, behavior: 'smooth' })
  document.querySelector<HTMLElement>('[data-testid="dropzone"]')?.focus({ preventScroll: true })
}

/**
 * One lazily loaded landing section. `oc-cv` skips its rendering work until it nears the viewport;
 * `name` is how its lazy import finds the prerendered markup to wait for (src/lib/hydrate-near.ts).
 */
function Island({ children, name }: { children: ReactNode; name: string }) {
  return (
    <div className="oc-cv" data-island={name}>
      <Suspense fallback={null}>{children}</Suspense>
    </div>
  )
}

/**
 * The lazily hydrated sections, memoised as a whole: a landing re-render (scroll state, an error
 * message) must not reach a section that has not hydrated yet, or React would drop its server
 * markup and client-render it instead.
 */
const Sections = memo(function Sections({ onError: showError }: { onError: (msg: string) => void }) {
  return (
    <>
      <Island name="demo">
        <Dashboard onError={showError} />
      </Island>
      <Island name="before-after">
        <BeforeAfter />
      </Island>
      <Island name="features">
        <FeatureGrid />
      </Island>
      <Island name="how">
        <HowItWorks />
      </Island>
      <Island name="use-cases">
        <UseCases />
      </Island>
      <Island name="styles">
        <StylesShowcase />
      </Island>
      <Island name="languages">
        <Languages />
      </Island>
      <Island name="privacy">
        <Privacy />
      </Island>
      <Island name="compare">
        <CompareTable onStart={focusDrop} />
      </Island>
      <Island name="agents">
        <Agents />
      </Island>
      <Island name="faq">
        <Faq />
      </Island>
      <Island name="star">
        <StarCta />
      </Island>
    </>
  )
})

const HeroDemoIsland = memo(function HeroDemoIsland() {
  return (
    <Suspense fallback={null}>
      <HeroDemo />
    </Suspense>
  )
})

const FooterIsland = memo(function FooterIsland() {
  return (
    <Island name="footer">
      <Footer />
    </Island>
  )
})

export function Landing() {
  const t = useT()
  const [drag, setDrag] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [scrolled, setScrolled] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const projectInputRef = useRef<HTMLInputElement>(null)
  /** A project file that was saved without its video, waiting for the user to pick the clip. */
  const [relink, setRelink] = useState<ProjectBundle | null>(null)
  /** The project that was open when the tab crashed or reloaded. */
  const [restore, setRestore] = useState<SessionMark | null>(null)
  const handleRef = useRef<(f: File) => void>(() => undefined)

  // Caption fonts for the style samples (and the Indic faces they pull in): once the page has
  // settled, so none of it competes with the first screen.
  useEffect(() => {
    afterSettle(() => void import('../captions/fonts'))
    return releaseIslands
  }, [])

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  // Accept drops anywhere on the page, with a full-window target while dragging.
  useEffect(() => {
    let depth = 0
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files')
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth++
      setDrag(true)
    }
    const over = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault()
    }
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth = Math.max(0, depth - 1)
      if (depth === 0 || !e.relatedTarget) setDrag(false)
    }
    const drop = (e: DragEvent) => {
      e.preventDefault()
      depth = 0
      setDrag(false)
      const f = e.dataTransfer?.files?.[0]
      if (f) handleRef.current(f)
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragover', over)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragover', over)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', drop)
    }
  }, [])

  const describe = (e: unknown) => {
    const key = friendlyErrorKey(e)
    return key ? t(key) : t('error.generic', { message: (e as Error)?.message ?? String(e) })
  }

  useEffect(() => {
    const mark = readSessionMark()
    if (!mark) return
    let live = true
    listProjects()
      .then((list) => {
        if (!live) return
        if (list.some((p) => p.id === mark.id)) setRestore(mark)
        else clearSessionMark()
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [])

  const projectError = (e: unknown) => {
    const err = e as { name?: string; code?: string; message?: string }
    if (err?.code === 'newer-version') return t('projfile.newer')
    return t('projfile.error', { message: err?.message ?? String(e) })
  }

  async function openProject(f: File) {
    setNotice(null)
    setError(null)
    setBusy(true)
    try {
      const { readProjectBundle, openProjectBundle } = await projectFile()
      const bundle = await readProjectBundle(f)
      if (!(await openProjectBundle(bundle))) {
        setRelink(bundle)
        setBusy(false)
      }
    } catch (e) {
      setError(projectError(e))
      setBusy(false)
    }
  }

  const restoreSession = async () => {
    if (!restore) return
    setBusy(true)
    const ok = await actions()
      .then((a) => a.openStored(restore.id))
      .catch(() => false)
    if (!ok) {
      setBusy(false)
      setError(t('hero.recentMissing'))
    }
    setRestore(null)
  }

  async function handle(f: File) {
    setNotice(null)
    if (f.name.toLowerCase().endsWith('.ocproj')) {
      void openProject(f)
      return
    }
    if (!isLikelyVideo(f)) {
      setError(t('error.unsupportedFile'))
      return
    }
    if (f.size > LARGE_FILE_BYTES) setNotice(t('error.tooLarge', { size: formatBytes(f.size) }))
    setBusy(true)
    setError(null)
    try {
      if (relink) {
        if (!(await (await projectFile()).relinkAndOpen(relink, f))) throw new Error(t('hero.recentMissing'))
      } else await (await actions()).openFile(f)
    } catch (e) {
      setError(describe(e))
      setBusy(false)
    }
  }
  useEffect(() => {
    handleRef.current = (f) => void handle(f)
  })
  // A video picked before the app started is still on the input: open it now.
  useEffect(() => {
    const input = inputRef.current
    const f = input?.files?.[0]
    if (!input || !f) return
    input.value = ''
    handleRef.current(f)
  }, [])

  const startSample = async () => {
    setBusy(true)
    try {
      await (await actions()).openSample()
    } catch (e) {
      setError(describe(e))
      setBusy(false)
    }
  }

  // Stable, so the memoised sections that take it (Dashboard) skip re-rendering with the hero.
  const showError = useCallback((msg: string) => {
    setError(msg)
    focusDrop()
  }, [])

  return (
    <div className="relative min-h-dvh overflow-x-clip">
      <a
        href="#main"
        className="sr-only z-[90] rounded-full bg-sun px-4 py-2 font-medium text-ink focus:not-sr-only focus:fixed focus:start-3 focus:top-3"
      >
        {t('nav.skip')}
      </a>
      {/* Ambient backdrop */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[1400px] overflow-hidden" aria-hidden>
        <div className="oc-glow absolute -start-40 -top-40 size-[640px] rounded-full bg-glow-a blur-[140px]" />
        <div className="oc-glow oc-glow-desk absolute -end-40 top-40 size-[560px] rounded-full bg-glow-b blur-[140px]" />
        <div className="oc-glow oc-glow-desk absolute start-1/3 top-[700px] size-[520px] rounded-full bg-glow-c blur-[160px]" />
        {/* Fine grid that fades out below the hero. */}
        <div className="absolute inset-0 bg-[linear-gradient(var(--oc-line)_1px,transparent_1px),linear-gradient(90deg,var(--oc-line)_1px,transparent_1px)] bg-[size:64px_64px] [mask-image:radial-gradient(ellipse_70%_55%_at_50%_0%,#000_30%,transparent_75%)]" />
        <div className="oc-grain" />
      </div>

      <header
        className={cx(
          'sticky top-0 z-40 transition-[background-color,border-color,backdrop-filter] duration-300',
          scrolled ? 'border-b border-line bg-bg/80 shadow-[0_8px_30px_-20px_rgb(0_0_0/0.5)] backdrop-blur-xl backdrop-saturate-150' : 'border-b border-transparent',
        )}
      >
        {/* Fixed height and no wrapping: the bar must not change size when the web fonts swap in (CLS). */}
        <div className="mx-auto flex h-[60px] max-w-7xl items-center gap-3 whitespace-nowrap px-[var(--spacing-gutter)]">
          <a href="#main" className="flex items-center gap-2.5 rounded-xl" aria-label="OpenCaptions">
            <Logo size={32} className="transition-transform duration-300 hover:-rotate-6" />
            <Wordmark className="text-xl" />
          </a>
          <span className="ms-1 hidden rounded-full border border-line px-2 py-0.5 font-mono text-[10px] text-muted sm:inline">v0.3 · MIT</span>
          <nav aria-label={t('nav.sections')} className="ms-4 hidden min-w-0 items-center gap-0.5 text-sm xl:flex">
            {NAV_SECTIONS.map((id) => (
              <a key={id} href={`#${id}`} className="rounded-full px-3 py-1.5 text-muted transition-colors hover:bg-raised hover:text-fg">
                {t(`footer.${id}`)}
              </a>
            ))}
          </nav>
          <div className="ms-auto flex shrink-0 items-center gap-2">
            <TopControls showShortcuts={false} githubClassName="sm:hidden" />
            <a
              href={REPO_URL}
              target="_blank"
              rel="noreferrer"
              className="hidden h-9 items-center gap-2 rounded-full bg-fg px-4 text-sm font-medium text-bg transition-transform hover:scale-[1.03] active:scale-[0.97] sm:inline-flex"
            >
              <GithubIcon className="size-4" /> {t('nav.github')}
            </a>
          </div>
        </div>
      </header>

      <main id="main" tabIndex={-1} className="outline-none">
        <div className="relative z-10 mx-auto grid max-w-7xl items-center gap-12 px-[var(--spacing-gutter)] pb-[var(--spacing-section)] pt-8 lg:grid-cols-[1.15fr_0.85fr] lg:pt-16">
          <section aria-labelledby="hero-title">
            {restore && (
              <div
                role="region"
                aria-label={t('restore.title')}
                data-testid="restore-banner"
                className="mb-5 flex animate-pop flex-wrap items-center gap-3 rounded-2xl border border-line bg-surface/80 px-4 py-3 backdrop-blur"
              >
                <History className="size-5 shrink-0 text-sun" aria-hidden />
                <div className="min-w-0 flex-1 text-sm">
                  <div className="font-semibold">{t('restore.title')}</div>
                  <div className="text-muted">{t('restore.d', { name: restore.name })}</div>
                </div>
                <div className="flex gap-2">
                  <Button variant="primary" size="sm" onClick={restoreSession} disabled={busy} data-testid="restore-open">
                    {t('restore.open')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      clearSessionMark()
                      setRestore(null)
                    }}
                    data-testid="restore-dismiss"
                  >
                    {t('restore.dismiss')}
                  </Button>
                </div>
              </div>
            )}
            <a
              href="#compare"
              className="group inline-flex items-center gap-2 rounded-full border border-line bg-surface/70 py-1 ps-1 pe-3 text-xs text-muted backdrop-blur transition-colors hover:border-line-strong hover:text-fg"
            >
              <span className="rounded-full bg-sun px-2 py-0.5 font-semibold text-ink">$0</span>
              {t('hero.eyebrow')}
              <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5 rtl:-scale-x-100" aria-hidden />
            </a>
            <h1 id="hero-title" className="mt-6 font-display text-display-xl font-extrabold text-balance">
              {t('hero.title.1')}
              <br />
              <span className="oc-gradient-text">{t('hero.title.2')}</span>
            </h1>
            <p className="mt-6 max-w-xl text-pretty text-lg leading-relaxed text-muted">{t('hero.subtitle')}</p>

            {/* Drop zone */}
            <div
              role="button"
              tabIndex={0}
              aria-busy={busy}
              data-testid="dropzone"
              onClick={() => !busy && inputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  inputRef.current?.click()
                }
              }}
              className={cx(
                'oc-dropzone group relative mt-8 cursor-pointer overflow-hidden rounded-[28px] p-[1.5px] shadow-[var(--shadow-md)] transition-transform duration-300 ease-[var(--ease-out)]',
                drag ? 'scale-[1.02]' : 'hover:scale-[1.01] active:scale-[0.995]',
              )}
            >
              <div className="flex flex-col items-center gap-4 rounded-[27px] bg-surface px-6 py-8 sm:flex-row sm:py-7">
                <div
                  className={cx(
                    'grid size-14 shrink-0 place-items-center rounded-2xl bg-sun text-ink transition-transform duration-300 group-hover:-rotate-6',
                    drag && 'rotate-6 scale-110',
                  )}
                >
                  {busy ? <Loader2 className="size-6 animate-spin" /> : <Upload className="size-6 transition-transform duration-300 group-hover:-translate-y-0.5" />}
                </div>
                <div className="text-center sm:text-start">
                  <div className="font-display text-xl font-semibold">{busy ? t('hero.opening') : drag ? t('hero.dropActive') : t('hero.drop')}</div>
                  <div className="text-sm text-muted">
                    <span className="underline decoration-sun decoration-2 underline-offset-4">{t('hero.browse')}</span> · {t('hero.formats')}
                  </div>
                </div>
                <ArrowRight className="ms-auto hidden size-5 text-muted transition-transform group-hover:translate-x-1 rtl:group-hover:-translate-x-1 sm:block rtl:-scale-x-100" aria-hidden />
              </div>
              <input
                ref={inputRef}
                type="file"
                accept="video/*,.mp4,.mov,.webm,.mkv,.m4v"
                className="hidden"
                data-testid="file-input"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  if (f) void handle(f)
                }}
              />
            </div>
            <div aria-live="polite">
              {error && (
                <p role="alert" data-testid="landing-error" className="mt-3 animate-pop rounded-xl bg-cut/10 px-3 py-2 text-sm text-cut">
                  {error}
                </p>
              )}
              {notice && !error && <p className="mt-3 animate-pop rounded-xl bg-sun/15 px-3 py-2 text-sm text-fg">{notice}</p>}
            </div>
            {relink && (
              <div className="mt-3 animate-pop rounded-2xl border border-sun/60 bg-sun/10 px-4 py-3 text-sm" data-testid="relink-panel" role="region" aria-label={t('projfile.relink.title', { name: relink.project.name })}>
                <div className="font-semibold">{t('projfile.relink.title', { name: relink.project.name })}</div>
                <p className="text-muted">{t('projfile.relink.d')}</p>
                <div className="mt-2 flex gap-2">
                  <Button variant="primary" size="sm" onClick={() => inputRef.current?.click()} disabled={busy} data-testid="relink-pick">
                    <Upload className="size-4" /> {t('projfile.relink.pick')}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setRelink(null)}>
                    {t('common.cancel')}
                  </Button>
                </div>
              </div>
            )}
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button variant="secondary" onClick={startSample} disabled={busy} data-testid="open-sample">
                <Play className="size-4 fill-current" /> {t('hero.sample')}
              </Button>
              <Button variant="ghost" onClick={() => projectInputRef.current?.click()} disabled={busy} data-testid="open-project-file">
                <FolderOpen className="size-4" /> {t('projfile.open')}
              </Button>
              <input
                ref={projectInputRef}
                type="file"
                accept=".ocproj"
                className="hidden"
                aria-label={t('projfile.open')}
                data-testid="project-file-input"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  if (f) void openProject(f)
                }}
              />
              <span className="text-xs text-muted">{t('hero.compare')}</span>
            </div>
            <TrustRow />
            <OfflineBadge />
            <PriceStrip />
          </section>

          <section className="relative mx-auto" aria-label={t('hero.previewLabel')}>
            <HeroDemoIsland />
          </section>
        </div>

        <Sections onError={showError} />

        <section className="oc-section" aria-labelledby="cta-title">
          <div className="oc-reveal relative overflow-hidden rounded-[var(--radius-hero)] bg-[#0b0b12] px-6 py-16 text-center text-white ring-1 ring-white/10 sm:px-12 sm:py-20">
            <div aria-hidden className="oc-glow pointer-events-none absolute -start-20 -top-24 size-80 rounded-full bg-sun/25 blur-3xl" />
            <div aria-hidden className="oc-glow pointer-events-none absolute -bottom-24 -end-16 size-80 rounded-full bg-rose/30 blur-3xl" />
            <div aria-hidden className="pointer-events-none absolute inset-0 bg-[linear-gradient(rgb(255_255_255/0.05)_1px,transparent_1px),linear-gradient(90deg,rgb(255_255_255/0.05)_1px,transparent_1px)] bg-[size:48px_48px] [mask-image:radial-gradient(ellipse_at_center,#000,transparent_70%)]" />
            <p className="relative mx-auto mb-6 inline-block rounded-2xl bg-black/50 px-4 py-2 font-display text-xl font-extrabold uppercase tracking-tight text-white ring-1 ring-white/10 [text-shadow:0_2px_0_#000] sm:text-2xl" aria-hidden>
              <WordPop text={t('cta.caption')} highlight={1} />
            </p>
            <h2 id="cta-title" className="relative mx-auto max-w-3xl font-display text-display font-extrabold text-balance">
              {t('cta.title')}
            </h2>
            <p className="relative mx-auto mt-4 max-w-lg text-white/80">{t('cta.body')}</p>
            <div className="relative mt-9 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={focusDrop}
                className="group inline-flex h-12 items-center gap-2 rounded-full bg-sun px-6 text-[15px] font-semibold text-ink shadow-[var(--shadow-glow)] transition-transform hover:scale-[1.03] active:scale-[0.97]"
              >
                <Upload className="size-4 transition-transform group-hover:-translate-y-0.5" aria-hidden /> {t('cta.drop')}
              </button>
              <button
                type="button"
                onClick={startSample}
                disabled={busy}
                className="inline-flex h-12 items-center gap-2 rounded-full border border-white/25 px-6 text-[15px] font-medium text-white transition-colors hover:bg-white/10 disabled:opacity-50"
              >
                <Play className="size-4 fill-current" aria-hidden /> {t('hero.sample')}
              </button>
            </div>
          </div>
        </section>
      </main>

      <FooterIsland />

      {drag && (
        <div className="pointer-events-none fixed inset-0 z-[60] grid animate-fade place-items-center bg-overlay p-6 backdrop-blur-md" data-testid="drop-overlay" aria-hidden>
          <div className="flex w-full max-w-2xl flex-col items-center gap-4 rounded-[2rem] border-2 border-dashed border-sun bg-surface/80 px-8 py-16 text-center shadow-2xl">
            <div className="grid size-16 animate-pop place-items-center rounded-2xl bg-sun text-ink">
              <Upload className="size-7" />
            </div>
            <div className="font-display text-3xl font-bold">{t('hero.dropActive')}</div>
            <div className="text-sm text-muted">{t('hero.formats')}</div>
          </div>
        </div>
      )}
    </div>
  )
}

function PriceStrip() {
  const t = useT()
  const [submagic, opus] = COMPETITORS
  const rows = [
    { name: submagic.name, price: t('compare.from', { price: submagic.from }), mark: t('price.cloud') },
    { name: opus.name, price: t('compare.from', { price: opus.from }), mark: t('price.cloud') },
    { name: 'OpenCaptions', price: t('price.free'), mark: t('price.us'), us: true },
  ]
  return (
    <div className="mt-8 grid max-w-xl grid-cols-3 gap-1.5 rounded-2xl border border-line bg-surface/60 p-1.5 text-[11px] backdrop-blur sm:text-xs" data-testid="price-strip">
      {rows.map((r) => (
        <div key={r.name} className={cx('min-w-0 rounded-xl px-2.5 py-2.5 sm:px-3', r.us ? 'bg-sun text-ink shadow-[var(--shadow-glow)]' : 'text-muted')}>
          <div className={cx('font-semibold', r.us ? 'text-ink' : 'text-fg')}>{r.name}</div>
          <div className={cx('mt-0.5 font-display text-sm font-bold leading-tight sm:text-base', !r.us && 'line-through decoration-cut/70')}>{r.price}</div>
          <div className={cx('mt-0.5', r.us ? 'text-ink/80' : 'text-muted')}>{r.mark}</div>
        </div>
      ))}
    </div>
  )
}

function TrustRow() {
  const t = useT()
  const items = [t('hero.trust.upload'), t('hero.trust.signup'), t('hero.trust.watermark'), t('hero.trust.offline')]
  return (
    <ul className="mt-5 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted" aria-label={t('hero.feature.private')}>
      {items.map((label) => (
        <li key={label} className="inline-flex items-center gap-1.5">
          <Check className="size-3.5 text-ok" aria-hidden /> {label}
        </li>
      ))}
    </ul>
  )
}
