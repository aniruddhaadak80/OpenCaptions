import { useId, useState } from 'react'
import { MoveHorizontal } from 'lucide-react'
import { PRESETS } from '../../captions/presets'
import { useT, type MessageKey } from '../../i18n'
import { cx } from '../../lib/cx'
import { DemoCanvas } from '../DemoCanvas'
import { SectionHeading } from './CompareTable'

const W = 270
const H = 480
const AFTER_STYLE = PRESETS.find((p) => p.id === 'hormozi') ?? PRESETS[0]
const AFTER_BRAND = { scale: 1.35, positionY: 0.62 }

/**
 * Interactive before / after: a raw landscape clip with a plain subtitle, fillers and a long
 * pause, against the same moment reframed to 9:16 with an animated caption (drawn by the real
 * caption renderer). A native range input drives the split, so it works with a mouse, touch and
 * the arrow keys, and screen readers announce the position.
 */
export function BeforeAfter() {
  const t = useT()
  const [pos, setPos] = useState(50)
  const id = useId()
  const points = [1, 2, 3] as const
  return (
    <section id="demo" className="relative z-10 mx-auto max-w-7xl scroll-mt-20 px-5 pb-24" aria-labelledby="demo-title" data-testid="before-after">
      <SectionHeading id="demo-title" kicker={t('demo.kicker')} title={t('demo.title')} lede={t('demo.lede')} />
      <div className="grid items-center gap-10 lg:grid-cols-[auto_1fr]">
        <div className="mx-auto">
          <div
            className="relative overflow-hidden rounded-[28px] shadow-2xl ring-1 ring-line focus-within:ring-2 focus-within:ring-sun"
            style={{ width: W, height: H }}
          >
            {/* Before: a landscape clip letterboxed in a vertical frame, plain small subtitle. */}
            <div className="absolute inset-0 grid place-items-center bg-black" aria-hidden>
              <div className="relative w-full" style={{ aspectRatio: '16 / 9', background: 'linear-gradient(135deg,#334155,#1e293b 55%,#0f172a)' }}>
                <div className="absolute left-1/2 top-[18%] size-14 -translate-x-1/2 rounded-full bg-slate-400/40" />
                <div className="absolute bottom-0 left-1/2 h-[38%] w-24 -translate-x-1/2 rounded-t-[40px] bg-slate-500/40" />
                <p className="absolute inset-x-2 bottom-1.5 text-center text-[9px] leading-tight text-white/90 [text-shadow:0_1px_2px_#000]">{t('demo.beforeText')}</p>
              </div>
              <span className="absolute left-3 top-[30%] rounded-full bg-cut/90 px-2 py-0.5 font-mono text-[10px] font-semibold text-white">{t('demo.pause')}</span>
            </div>
            {/* After: reframed 9:16 with an animated caption, revealed right of the handle. */}
            <div className="absolute inset-0" style={{ clipPath: `inset(0 0 0 ${pos}%)` }}>
              <DemoCanvas style={AFTER_STYLE} text="Today I'll show you the trick" width={W} height={H} hue={28} brand={AFTER_BRAND} label={t('demo.afterLabel')} />
            </div>
            <span className="pointer-events-none absolute left-3 top-3 rounded-full bg-black/70 px-2.5 py-1 text-xs font-semibold text-white" aria-hidden>
              {t('demo.before')}
            </span>
            <span className="pointer-events-none absolute right-3 top-3 rounded-full bg-sun px-2.5 py-1 text-xs font-semibold text-ink" aria-hidden>
              {t('demo.after')}
            </span>
            <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow-[0_0_12px_rgba(0,0,0,0.6)]" style={{ left: `calc(${pos}% - 1px)` }} aria-hidden>
              <span className="absolute left-1/2 top-1/2 grid size-9 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-white text-ink shadow-lg">
                <MoveHorizontal className="size-4" />
              </span>
            </div>
            <input
              id={id}
              type="range"
              min={0}
              max={100}
              step={1}
              value={pos}
              onChange={(e) => setPos(Number(e.target.value))}
              aria-label={t('demo.slider')}
              aria-valuetext={t('demo.valueText', { pct: 100 - pos })}
              data-testid="before-after-slider"
              className="absolute inset-0 h-full w-full cursor-ew-resize opacity-0"
            />
          </div>
          <div className="mt-4 flex justify-center gap-2" role="group" aria-label={t('demo.slider')}>
            {(
              [
                ['demo.before', 100],
                ['demo.after', 0],
              ] as const
            ).map(([key, v]) => (
              <button
                key={key}
                type="button"
                onClick={() => setPos(v)}
                aria-pressed={pos === v}
                className={cx(
                  'rounded-full border px-4 py-1.5 text-sm font-medium transition-colors',
                  pos === v ? 'border-fg bg-fg text-bg' : 'border-line bg-surface text-fg hover:border-fg/30',
                )}
              >
                {t(key)}
              </button>
            ))}
          </div>
        </div>
        <ol className="grid gap-4">
          {points.map((n) => (
            <li key={n} className="flex gap-4 rounded-[var(--radius-card)] border border-line bg-surface p-5">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-sun font-display text-base font-bold text-ink" aria-hidden>
                {n}
              </span>
              <div>
                <h3 className="font-semibold">{t(`demo.point.${n}` as MessageKey)}</h3>
                <p className="mt-1 text-sm leading-relaxed text-muted">{t(`demo.point.${n}.d` as MessageKey)}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}
