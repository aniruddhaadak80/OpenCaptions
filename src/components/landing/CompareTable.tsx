import type { ReactNode } from 'react'
import { ArrowRight, Check, X as XIcon } from 'lucide-react'
import { formatDate, useT, type MessageKey } from '../../i18n'
import { cx } from '../../lib/cx'
import { Logo } from '../Logo'
import { COMPETITORS, PRICES_CHECKED } from './pricing'
import { SectionHeading } from './Section'

export { SectionHeading } from './Section'

/** Feature-by-feature comparison with dated public prices (see ./pricing.ts). */
export function CompareTable({ onStart }: { onStart: () => void }) {
  const t = useT()
  const mark = (good: boolean, label: string) => (
    <span className={cx('inline-flex items-center gap-1.5 font-medium', good ? 'text-ok' : 'text-cut')}>
      <span className={cx('grid size-5 shrink-0 place-items-center rounded-full', good ? 'bg-ok/15' : 'bg-cut/10')}>
        {good ? <Check className="size-3.5" strokeWidth={3} aria-hidden /> : <XIcon className="size-3.5" strokeWidth={3} aria-hidden />}
      </span>
      {label}
    </span>
  )
  const yes = t('compare.yes')
  const no = t('compare.no')
  const rows: { label: string; them: ReactNode[]; us: ReactNode }[] = [
    {
      label: t('compare.price'),
      them: COMPETITORS.map((c) => (
        <span key={c.name} className="whitespace-nowrap">
          <span className="font-display text-[15px] font-semibold text-fg">{t('compare.from', { price: c.from })}</span>
          {c.monthly && <span className="block text-xs text-muted">{t('compare.monthly', { price: c.monthly })}</span>}
        </span>
      )),
      us: <strong className="font-display text-lg font-bold">{t('compare.free')}</strong>,
    },
    {
      label: t('compare.freePlan'),
      them: COMPETITORS.map((c) => mark(false, t(`compare.freeTier.${c.free}` as MessageKey))),
      us: mark(true, t('compare.freeTier.us')),
    },
    { label: t('compare.upload'), them: COMPETITORS.map(() => mark(false, yes)), us: mark(true, no) },
    { label: t('compare.account'), them: COMPETITORS.map(() => mark(false, yes)), us: mark(true, no) },
    { label: t('compare.offline'), them: COMPETITORS.map(() => mark(false, no)), us: mark(true, yes) },
    { label: t('compare.open'), them: COMPETITORS.map(() => mark(false, no)), us: mark(true, t('compare.mit')) },
  ]
  return (
    <section id="compare" className="oc-section scroll-mt-20" aria-labelledby="compare-title">
      <SectionHeading id="compare-title" kicker={t('compare.kicker')} title={t('compare.title')} lede={t('compare.lede')} />
      <div className="oc-reveal oc-scroll oc-card overflow-x-auto shadow-[var(--shadow-md)]" tabIndex={0} role="region" aria-label={t('compare.tableRegion')}>
        <table className="w-full min-w-[880px] text-start text-sm" data-testid="compare-table">
          <caption className="sr-only">{t('compare.caption', { date: formatDate(new Date(`${PRICES_CHECKED}T12:00:00Z`), { dateStyle: 'long' }) })}</caption>
          <thead>
            <tr className="border-b border-line text-xs uppercase tracking-wider text-muted">
              <th scope="col" className="sticky start-0 z-10 bg-surface px-5 py-4 text-start font-semibold">
                {t('compare.feature')}
              </th>
              {COMPETITORS.map((c) => (
                <th key={c.name} scope="col" className="px-4 py-4 text-start font-semibold normal-case tracking-normal text-fg">
                  {c.name}
                </th>
              ))}
              <th scope="col" className="bg-sun/15 px-5 py-4 text-start font-semibold normal-case tracking-normal text-fg">
                <span className="inline-flex items-center gap-2">
                  <Logo size={20} /> OpenCaptions
                </span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label} className="border-b border-line transition-colors last:border-0 hover:bg-raised/40">
                <th scope="row" className="sticky start-0 z-10 bg-surface px-5 py-4 text-start font-medium">
                  {r.label}
                </th>
                {r.them.map((cell, i) => (
                  <td key={i} className="px-4 py-4 text-muted">
                    {cell}
                  </td>
                ))}
                <td className="bg-sun/10 px-5 py-4">{r.us}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
        <p className="max-w-2xl text-xs leading-relaxed text-muted">
          {t('compare.note', { date: formatDate(new Date(`${PRICES_CHECKED}T12:00:00Z`), { dateStyle: 'long' }) })}{' '}
          {COMPETITORS.map((c, i) => (
            <span key={c.name}>
              <a href={c.url} target="_blank" rel="noreferrer" className="underline decoration-line-strong underline-offset-2 hover:text-fg">
                {c.name}
              </a>
              {i < COMPETITORS.length - 1 ? ', ' : '.'}
            </span>
          ))}
        </p>
        <button
          type="button"
          onClick={onStart}
          className="group inline-flex h-11 items-center gap-2 rounded-full bg-sun px-5 text-sm font-semibold text-ink shadow-[var(--shadow-glow)] transition-transform hover:scale-[1.03] active:scale-[0.97]"
        >
          {t('compare.cta')} <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5 rtl:-scale-x-100" aria-hidden />
        </button>
      </div>
    </section>
  )
}
