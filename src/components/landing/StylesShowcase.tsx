import { useMemo, useState } from 'react'
import { PRESETS, searchStyles, STYLE_CATEGORIES } from '../../captions/presets'
import type { StyleCategory } from '../../captions/types'
import { styleTagline, useT, type MessageKey } from '../../i18n'
import { cx } from '../../lib/cx'
import { DemoCanvas } from '../DemoCanvas'
import { SectionHeading } from './Section'

const LANE_BRAND = { scale: 1.5, positionY: 0.6 }

/** Gallery of every caption style, drawn live by the production renderer, filterable by category. */
export function StylesShowcase() {
  const t = useT()
  const [cat, setCat] = useState<StyleCategory | 'all'>('all')
  const shown = useMemo(() => searchStyles(PRESETS, '', { category: cat }), [cat])
  const cats: (StyleCategory | 'all')[] = ['all', ...STYLE_CATEGORIES]
  return (
    <section id="styles" className="relative z-10 scroll-mt-20 pb-[var(--spacing-section)]" aria-labelledby="styles-title">
      <div className="mx-auto max-w-7xl px-[var(--spacing-gutter)]">
        <SectionHeading id="styles-title" kicker={t('hero.stylesCount', { count: PRESETS.length })} title={t('hero.styles')} lede={t('hero.styles.lede')} />
        <div role="radiogroup" aria-label={t('styles.filter')} className="oc-reveal -mt-4 mb-6 flex flex-wrap gap-1.5" data-testid="styles-filter">
          {cats.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={cat === c}
              onClick={() => setCat(c)}
              className={cx(
                'rounded-full border px-3.5 py-1.5 text-[13px] font-medium transition-all duration-200 active:scale-95',
                cat === c ? 'border-transparent bg-fg text-bg' : 'border-line bg-surface text-muted hover:border-line-strong hover:text-fg',
              )}
            >
              {c === 'all' ? t('styles.all') : t(`styles.cat.${c}` as MessageKey)}
            </button>
          ))}
        </div>
      </div>
      {/* Focusable so keyboard users can scroll the gallery with the arrow keys. */}
      <div
        tabIndex={0}
        role="region"
        aria-label={t('hero.stylesCount', { count: PRESETS.length })}
        className="oc-scroll flex gap-4 overflow-x-auto px-[var(--spacing-gutter)] pb-4 [mask-image:linear-gradient(90deg,transparent,#000_3%,#000_97%,transparent)]"
      >
        {shown.map((s) => (
          <figure key={s.id} className="group w-[180px] shrink-0">
            <div className="oc-lift overflow-hidden rounded-3xl ring-1 ring-line transition-shadow group-hover:shadow-[var(--shadow-glow)]">
              <DemoCanvas
                style={s}
                text="Make every word count"
                width={180}
                height={320}
                hue={(PRESETS.indexOf(s) * 37 + 200) % 360}
                brand={LANE_BRAND}
                label={t('hero.stylePreview', { name: s.name })}
              />
            </div>
            <figcaption className="mt-2.5 px-1 text-sm font-semibold">
              {s.name} <span className="block truncate text-xs font-normal text-muted">{styleTagline(s)}</span>
            </figcaption>
          </figure>
        ))}
      </div>
    </section>
  )
}
