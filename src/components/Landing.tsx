import { useEffect, useRef, useState } from 'react'
import { ArrowRight, AudioLines, Check, Clock, Lock, Play, Ratio, Trash, Upload, WifiOff, X as XIcon } from 'lucide-react'
import { openFile, openSample, openStored } from '../app/actions'
import { friendlyErrorKey, isLikelyVideo, LARGE_FILE_BYTES } from '../app/errors'
import { PRESETS, getPreset } from '../captions/presets'
import { useT } from '../i18n'
import { formatBytes, formatTime } from '../lib/media'
import { deleteProject, listProjects, type ProjectSummary } from '../state/persist'
import { DemoCanvas } from './DemoCanvas'
import { Logo, Wordmark } from './Logo'
import { REPO_URL, TopControls, GithubIcon } from './TopControls'
import { Button } from './ui'
import { cx } from '../lib/cx'

const HERO_STYLES = ['hormozi', 'beast', 'highlight', 'neon', 'karaoke', 'doodle', 'storyteller', 'punch']
const HERO_BRAND = { scale: 1.25, positionY: 0.62 }
const LANE_BRAND = { scale: 1.5, positionY: 0.6 }
const HERO_LINES = [
  'Stop scrolling this is the part that matters',
  'You can make this for free',
  'Captions that hit different',
  'Nothing leaves your device',
]

export function Landing() {
  const t = useT()
  const [drag, setDrag] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [recent, setRecent] = useState<ProjectSummary[]>([])
  const [heroIdx, setHeroIdx] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    listProjects().then(setRecent).catch(() => undefined)
  }, [])

  useEffect(() => {
    const id = setInterval(() => setHeroIdx((i) => (i + 1) % HERO_STYLES.length), 3600)
    return () => clearInterval(id)
  }, [])

  // Accept drops anywhere on the page.
  useEffect(() => {
    const over = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) {
        e.preventDefault()
        setDrag(true)
      }
    }
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) setDrag(false)
    }
    const drop = (e: DragEvent) => {
      e.preventDefault()
      setDrag(false)
      const f = e.dataTransfer?.files?.[0]
      if (f) void handle(f)
    }
    window.addEventListener('dragover', over)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragover', over)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', drop)
    }
  })

  const describe = (e: unknown) => {
    const key = friendlyErrorKey(e)
    return key ? t(key) : t('error.generic', { message: (e as Error)?.message ?? String(e) })
  }

  async function handle(f: File) {
    setNotice(null)
    if (!isLikelyVideo(f)) {
      setError(t('error.unsupportedFile'))
      return
    }
    if (f.size > LARGE_FILE_BYTES) setNotice(t('error.tooLarge', { size: formatBytes(f.size) }))
    setBusy(true)
    setError(null)
    try {
      await openFile(f)
    } catch (e) {
      setError(describe(e))
      setBusy(false)
    }
  }

  const heroStyle = getPreset(HERO_STYLES[heroIdx])

  return (
    <div className="relative min-h-dvh overflow-x-hidden">
      {/* Ambient backdrop */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
        <div className="absolute -left-40 -top-40 size-[640px] rounded-full bg-sun/20 blur-[140px] dark:bg-sun/10" />
        <div className="absolute -right-40 top-40 size-[560px] rounded-full bg-rose/20 blur-[140px] dark:bg-rose/15" />
        <div className="absolute bottom-0 left-1/3 size-[520px] rounded-full bg-ember/15 blur-[160px] dark:bg-ember/10" />
        <div className="oc-grain" />
      </div>

      <header className="relative z-10 mx-auto flex max-w-7xl items-center gap-3 px-5 py-5">
        <Logo size={34} />
        <Wordmark className="text-xl" />
        <span className="ml-2 hidden rounded-full border border-line px-2 py-0.5 font-mono text-[10px] text-muted sm:inline">v0.1 · MIT</span>
        <div className="ml-auto flex items-center gap-2">
          <TopControls showShortcuts={false} githubClassName="sm:hidden" />
          <a
            href={REPO_URL}
            target="_blank"
            rel="noreferrer"
            className="hidden items-center gap-2 rounded-full bg-fg px-4 py-2 text-sm font-medium text-bg transition-transform hover:scale-[1.03] sm:inline-flex"
          >
            <GithubIcon className="size-4" /> {t('nav.github')}
          </a>
        </div>
      </header>

      <main id="main">
      <div className="relative z-10 mx-auto grid max-w-7xl items-center gap-12 px-5 pb-16 pt-6 lg:grid-cols-[1.15fr_0.85fr] lg:pt-12">
        <section className="animate-rise" aria-labelledby="hero-title">
          <div className="inline-flex items-center gap-2 rounded-full border border-line bg-surface/70 px-3 py-1 text-xs text-muted backdrop-blur">
            <span className="size-1.5 rounded-full bg-emerald-500 shadow-[0_0_8px] shadow-emerald-500" />
            {t('hero.eyebrow')}
          </div>
          <h1 id="hero-title" className="mt-5 font-display text-[clamp(2.8rem,7vw,5.6rem)] font-extrabold leading-[0.92] tracking-[-0.04em]">
            {t('hero.title.1')}
            <br />
            <span className="oc-gradient-text">{t('hero.title.2')}</span>
          </h1>
          <p className="mt-6 max-w-xl text-lg leading-relaxed text-muted">{t('hero.subtitle')}</p>

          {/* Drop zone */}
          <div
            role="button"
            tabIndex={0}
            aria-label={`${t('hero.drop')}, ${t('hero.browse')} (${t('hero.formats')})`}
            aria-busy={busy}
            data-testid="dropzone"
            onClick={() => inputRef.current?.click()}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && inputRef.current?.click()}
            className={cx(
              'group relative mt-8 cursor-pointer overflow-hidden rounded-[28px] p-[1.5px] transition-transform',
              drag ? 'scale-[1.02]' : 'hover:scale-[1.01]',
            )}
            style={{ background: 'linear-gradient(120deg,#facc15,#f97316,#ec4899,#facc15)', backgroundSize: '200% 100%' }}
          >
            <div className="flex flex-col items-center gap-4 rounded-[27px] bg-surface px-6 py-8 sm:flex-row sm:py-7">
              <div className={cx('grid size-14 shrink-0 place-items-center rounded-2xl bg-sun text-ink transition-transform', drag && 'scale-110 rotate-6')}>
                <Upload className="size-6" />
              </div>
              <div className="text-center sm:text-left">
                <div className="font-display text-xl font-semibold">{busy ? t('common.loading') : drag ? t('hero.dropActive') : t('hero.drop')}</div>
                <div className="text-sm text-muted">
                  <span className="underline decoration-sun decoration-2 underline-offset-4">{t('hero.browse')}</span> · {t('hero.formats')}
                </div>
              </div>
              <ArrowRight className="ml-auto hidden size-5 text-muted transition-transform group-hover:translate-x-1 sm:block" />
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
              <p role="alert" data-testid="landing-error" className="mt-3 rounded-xl bg-cut/10 px-3 py-2 text-sm text-cut">
                {error}
              </p>
            )}
            {notice && !error && <p className="mt-3 rounded-xl bg-sun/15 px-3 py-2 text-sm text-fg">{notice}</p>}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button
              variant="secondary"
              onClick={async () => {
                setBusy(true)
                try {
                  await openSample()
                } catch (e) {
                  setError(describe(e))
                  setBusy(false)
                }
              }}
              disabled={busy}
              data-testid="open-sample"
            >
              <Play className="size-4 fill-current" /> {t('hero.sample')}
            </Button>
            <span className="text-xs text-muted">{t('hero.compare')}</span>
          </div>
          <TrustRow />
          <PriceStrip />
        </section>

        {/* Phone mock */}
        <section className="relative mx-auto" aria-label={t('hero.previewLabel')}>
          <div className="relative w-[290px] rotate-[2deg] rounded-[46px] bg-[#0b0b12] p-3 shadow-[0_50px_120px_-30px_rgba(236,72,153,0.45),0_0_0_1px_rgba(255,255,255,0.08)] sm:w-[320px]">
            <div className="absolute left-1/2 top-5 z-10 h-6 w-24 -translate-x-1/2 rounded-full bg-black" />
            <div className="overflow-hidden rounded-[36px]">
              <DemoCanvas
                key={heroStyle.id}
                style={heroStyle}
                text={HERO_LINES[heroIdx % HERO_LINES.length]}
                width={296}
                height={526}
                hue={(heroIdx * 47 + 250) % 360}
                className="block h-auto w-full"
                label={t('hero.demoLabel')}
                brand={HERO_BRAND}
              />
            </div>
            <div className="pointer-events-none absolute inset-x-6 bottom-8 flex items-center justify-between text-[10px] font-semibold uppercase tracking-widest text-white/70">
              <span>@you</span>
              <span>♥ 48.2K</span>
            </div>
          </div>
          <div className="absolute -left-10 top-16 hidden rotate-[-8deg] animate-float rounded-2xl border border-line bg-surface/90 px-3 py-2 text-xs shadow-xl backdrop-blur sm:block" style={{ ['--r' as string]: '-8deg' }}>
            <div className="text-muted">{t('hero.styleLabel')}</div>
            <div className="font-display text-base font-bold">{heroStyle.name}</div>
          </div>
          <div className="absolute -right-8 bottom-24 hidden animate-float rounded-2xl border border-line bg-surface/90 px-3 py-2 text-xs shadow-xl backdrop-blur [animation-delay:1.2s] sm:block" style={{ ['--r' as string]: '6deg' }}>
            <div className="flex items-center gap-1.5 text-cut">
              <span className="size-1.5 rounded-full bg-cut" /> {t('hero.silenceCut')}
            </div>
          </div>
        </section>
      </div>

      <section className="relative z-10 mx-auto grid max-w-7xl gap-4 px-5 pb-16 sm:grid-cols-2 lg:grid-cols-4" aria-label={t('hero.feature.private')}>
        {[
          { icon: AudioLines, title: t('hero.feature.captions'), body: t('hero.feature.captions.d') },
          { icon: Clock, title: t('hero.feature.cuts'), body: t('hero.feature.cuts.d') },
          { icon: Ratio, title: t('hero.feature.reframe'), body: t('hero.feature.reframe.d') },
          { icon: Lock, title: t('hero.feature.private'), body: t('hero.feature.private.d') },
        ].map(({ icon: Icon, title, body }, i) => (
          <div key={title} className="animate-rise rounded-3xl border border-line bg-surface/70 p-5 backdrop-blur" style={{ animationDelay: `${120 + i * 70}ms` }}>
            <div className="mb-4 grid size-10 place-items-center rounded-xl bg-raised text-sun">
              <Icon className="size-5" aria-hidden />
            </div>
            <h2 className="text-base font-semibold">{title}</h2>
            <p className="mt-1 text-sm text-muted">{body}</p>
          </div>
        ))}
      </section>

      <HowItWorks />

      <section className="relative z-10 pb-20" aria-labelledby="styles-title">
        <div className="mx-auto mb-5 flex max-w-7xl items-end justify-between px-5">
          <h2 id="styles-title" className="font-display text-3xl font-bold tracking-tight">{t('hero.styles')}</h2>
          <span className="text-sm text-muted">{t('hero.stylesCount', { count: PRESETS.length })}</span>
        </div>
        {/* Focusable so keyboard users can scroll the gallery with the arrow keys. */}
        <div
          tabIndex={0}
          role="region"
          aria-label={t('hero.stylesCount', { count: PRESETS.length })}
          className="oc-scroll flex gap-4 overflow-x-auto px-5 pb-4 [mask-image:linear-gradient(90deg,transparent,#000_3%,#000_97%,transparent)]"
        >
          {PRESETS.map((s, i) => (
            <figure key={s.id} className="w-[180px] shrink-0">
              <div className="overflow-hidden rounded-3xl ring-1 ring-line">
                <DemoCanvas
                  style={s}
                  text="Make every word count"
                  width={180}
                  height={320}
                  hue={(i * 37 + 200) % 360}
                  brand={LANE_BRAND}
                  label={t('hero.stylePreview', { name: s.name })}
                />
              </div>
              <figcaption className="mt-2 px-1 text-sm font-semibold">
                {s.name} <span className="block truncate text-xs font-normal text-muted">{s.tagline}</span>
              </figcaption>
            </figure>
          ))}
        </div>
      </section>

      <CompareTable />

      {recent.length > 0 && (
        <section className="relative z-10 mx-auto max-w-7xl px-5 pb-20" aria-labelledby="recent-title">
          <h2 id="recent-title" className="mb-4 font-display text-2xl font-bold tracking-tight">{t('hero.recent')}</h2>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {recent.map((r) => (
              <li key={r.id} className="group flex items-center gap-3 rounded-2xl border border-line bg-surface/70 p-3">
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  onClick={async () => {
                    if (!(await openStored(r.id))) {
                      setError(t('hero.recentMissing'))
                      window.scrollTo({ top: 0, behavior: 'smooth' })
                    }
                  }}
                >
                  <div className="grid size-11 shrink-0 place-items-center rounded-xl bg-raised font-display text-xs font-bold text-sun">
                    {getPreset(r.styleId).name.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="truncate font-medium">{r.name}</div>
                    <div className="text-xs text-muted">
                      {t('hero.recentMeta', { duration: formatTime(r.duration), words: r.words, date: new Date(r.updatedAt).toLocaleDateString() })}
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  aria-label={`${t('common.delete')} ${r.name}`}
                  className="rounded-full p-2 text-muted transition-opacity hover:bg-cut/10 hover:text-cut group-hover:opacity-100 focus:opacity-100 [@media(hover:hover)]:opacity-0"
                  onClick={async () => {
                    await deleteProject(r.id)
                    setRecent(await listProjects())
                  }}
                >
                  <Trash className="size-4" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      </main>

      <footer className="relative z-10 border-t border-line">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-3 px-5 py-8 text-sm text-muted sm:flex-row">
          <div className="flex items-center gap-2">
            <Logo size={20} /> {t('footer.made')}{' '}
            <a className="text-fg underline decoration-sun underline-offset-4" href="https://github.com/aniruddhaadak80" target="_blank" rel="noreferrer">
              Aniruddha Adak
            </a>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <WifiOff className="size-3.5" aria-hidden /> {t('footer.offline')}
          </div>
        </div>
      </footer>
    </div>
  )
}

function PriceStrip() {
  const t = useT()
  const rows = [
    { name: 'Submagic', price: '$12–19/mo', mark: t('price.cloud') },
    { name: 'OpusClip', price: '$15–29/mo', mark: t('price.cloud') },
    { name: 'OpenCaptions', price: t('price.free'), mark: t('price.us'), us: true },
  ]
  return (
    <div className="mt-8 grid max-w-xl grid-cols-3 overflow-hidden rounded-2xl border border-line text-[11px] sm:text-xs" data-testid="price-strip">
      {rows.map((r) => (
        <div key={r.name} className={cx('min-w-0 px-2.5 py-3 sm:px-3', r.us ? 'bg-sun text-ink' : 'bg-surface/60 text-muted')}>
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
          <Check className="size-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden /> {label}
        </li>
      ))}
    </ul>
  )
}

function HowItWorks() {
  const t = useT()
  const steps = [1, 2, 3] as const
  return (
    <section className="relative z-10 mx-auto max-w-7xl px-5 pb-16" aria-labelledby="how-title">
      <h2 id="how-title" className="mb-5 font-display text-3xl font-bold tracking-tight">
        {t('hero.howTitle')}
      </h2>
      <ol className="grid gap-4 sm:grid-cols-3">
        {steps.map((n) => (
          <li key={n} className="flex gap-4 rounded-3xl border border-line bg-surface/70 p-5 backdrop-blur">
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-sun font-display text-base font-bold text-ink" aria-hidden>
              {n}
            </span>
            <div>
              <h3 className="font-semibold">{t(`hero.how.${n}`)}</h3>
              <p className="mt-1 text-sm text-muted">{t(`hero.how.${n}.d`)}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}

/** Feature-by-feature comparison. Competitor prices from submagic.co/pricing and opus.pro/pricing (Dec 2026). */
function CompareTable() {
  const t = useT()
  const yes = (good: boolean) => (
    <span className={cx('inline-flex items-center gap-1 font-medium', good ? 'text-emerald-700 dark:text-emerald-400' : 'text-cut')}>
      {good ? <Check className="size-4" aria-hidden /> : <XIcon className="size-4" aria-hidden />}
    </span>
  )
  const cell = (v: boolean, good: boolean) => (
    <>
      {yes(good)} {v ? t('compare.yes') : t('compare.no')}
    </>
  )
  const rows: { label: string; them: [React.ReactNode, React.ReactNode]; us: React.ReactNode }[] = [
    { label: t('compare.price'), them: ['$12–69/mo', '$15–29/mo'], us: <strong>{t('compare.free')}</strong> },
    { label: t('compare.upload'), them: [cell(true, false), cell(true, false)], us: cell(false, true) },
    { label: t('compare.account'), them: [cell(true, false), cell(true, false)], us: cell(false, true) },
    { label: t('compare.watermark'), them: [cell(true, false), cell(true, false)], us: cell(false, true) },
    { label: t('compare.offline'), them: [cell(false, false), cell(false, false)], us: cell(true, true) },
    { label: t('compare.open'), them: [cell(false, false), cell(false, false)], us: cell(true, true) },
  ]
  return (
    <section className="relative z-10 mx-auto max-w-7xl px-5 pb-20" aria-labelledby="compare-title">
      <h2 id="compare-title" className="mb-5 font-display text-3xl font-bold tracking-tight">
        {t('compare.title')}
      </h2>
      <div className="overflow-x-auto rounded-3xl border border-line bg-surface/70 backdrop-blur" tabIndex={0} role="region" aria-labelledby="compare-title">
        <table className="w-full min-w-[520px] text-left text-sm" data-testid="compare-table">
          <thead>
            <tr className="border-b border-line text-xs uppercase tracking-wider text-muted">
              <th scope="col" className="px-4 py-3 font-semibold">{t('compare.feature')}</th>
              <th scope="col" className="px-4 py-3 font-semibold">Submagic</th>
              <th scope="col" className="px-4 py-3 font-semibold">OpusClip</th>
              <th scope="col" className="bg-sun/15 px-4 py-3 font-semibold text-fg">OpenCaptions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label} className="border-b border-line last:border-0">
                <th scope="row" className="px-4 py-3 font-medium">{r.label}</th>
                <td className="px-4 py-3 text-muted">{r.them[0]}</td>
                <td className="px-4 py-3 text-muted">{r.them[1]}</td>
                <td className="bg-sun/10 px-4 py-3">{r.us}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted">{t('compare.note')}</p>
        <a
          href="#main"
          onClick={(e) => {
            e.preventDefault()
            window.scrollTo({ top: 0, behavior: 'smooth' })
            document.querySelector<HTMLElement>('[data-testid="dropzone"]')?.focus({ preventScroll: true })
          }}
          className="inline-flex h-10 items-center gap-2 rounded-full bg-sun px-4 text-sm font-medium text-ink"
        >
          {t('compare.cta')} <ArrowRight className="size-4" aria-hidden />
        </a>
      </div>
    </section>
  )
}
