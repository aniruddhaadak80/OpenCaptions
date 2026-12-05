import { useEffect, useRef, useState } from 'react'
import { Download, Upload, WandSparkles } from 'lucide-react'
import { useT, type MessageKey } from '../../i18n'
import { SectionHeading } from './Section'

const STEPS = [
  { n: 1, icon: Upload },
  { n: 2, icon: WandSparkles },
  { n: 3, icon: Download },
] as const

/**
 * Product walkthrough clip: nothing is fetched until it scrolls near the viewport
 * (preload="none", no src or poster until then; a poster is fetched even off screen), it only plays while visible, and it never
 * autoplays for reduced motion. Fixed aspect ratio, so it never shifts layout.
 */
function DemoVideo({ label }: { label: string }) {
  const ref = useRef<HTMLVideoElement>(null)
  const [reduce] = useState(() => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches)
  const base = import.meta.env.BASE_URL

  useEffect(() => {
    const v = ref.current
    if (!v || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          // Not a React prop: the URL is assigned once, the first time the clip comes near.
          if (!v.getAttribute('src')) {
            v.poster = `${base}media/demo-poster.webp`
            v.src = `${base}media/demo.mp4`
          }
          if (!reduce) void v.play().catch(() => undefined)
        } else v.pause()
      },
      { rootMargin: '200px' },
    )
    io.observe(v)
    return () => io.disconnect()
  }, [base, reduce])

  return (
    <video
      ref={ref}
      width={800}
      height={500}
      muted
      loop
      playsInline
      preload="none"
      controls={reduce}
      aria-label={label}
      data-testid="demo-video"
      className="block aspect-[8/5] h-auto w-full bg-[#0b0b12]"
    />
  )
}

export function HowItWorks() {
  const t = useT()
  return (
    <section id="how" className="oc-section scroll-mt-20" aria-labelledby="how-title">
      <SectionHeading id="how-title" kicker={t('how.kicker')} title={t('hero.howTitle')} lede={t('how.lede')} />
      <div className="grid items-center gap-10 lg:grid-cols-[0.9fr_1.1fr]">
        <ol className="oc-reveal-stagger relative grid gap-3">
          {/* Connector line between the step badges (logical start edge, RTL safe). */}
          <span aria-hidden className="absolute inset-y-8 start-[2.15rem] w-px bg-gradient-to-b from-sun via-ember to-rose opacity-50" />
          {STEPS.map(({ n, icon: Icon }) => (
            <li key={n} className="oc-lift relative flex gap-4 rounded-[var(--radius-card)] border border-line bg-surface p-5">
              <span className="relative grid size-9 shrink-0 place-items-center rounded-full bg-sun font-display text-base font-bold text-ink shadow-[var(--shadow-glow)]" aria-hidden>
                {n}
              </span>
              <div className="min-w-0">
                <h3 className="flex items-center gap-2 font-display text-lg font-semibold tracking-tight">
                  {t(`hero.how.${n}` as MessageKey)} <Icon className="size-4 text-muted" aria-hidden />
                </h3>
                <p className="mt-1 text-sm leading-relaxed text-muted">{t(`hero.how.${n}.d` as MessageKey)}</p>
              </div>
            </li>
          ))}
        </ol>
        <figure className="oc-reveal oc-tilt overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface shadow-[var(--shadow-lg)]">
          <div className="flex items-center gap-1.5 border-b border-line px-4 py-2.5" aria-hidden>
            <span className="size-2.5 rounded-full bg-[#ff5f57]" />
            <span className="size-2.5 rounded-full bg-[#febc2e]" />
            <span className="size-2.5 rounded-full bg-[#28c840]" />
            <span className="ms-3 truncate rounded-full bg-raised px-3 py-0.5 font-mono text-[11px] text-muted">aniruddhaadak80.github.io/OpenCaptions</span>
          </div>
          <DemoVideo label={t('how.videoLabel')} />
          <figcaption className="sr-only">{t('how.videoLabel')}</figcaption>
        </figure>
      </div>
    </section>
  )
}
