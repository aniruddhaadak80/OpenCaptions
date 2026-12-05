import { Plus } from 'lucide-react'
import { useT, type MessageKey } from '../../i18n'
import { SectionHeading } from './Section'

const QUESTIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const

/** Native <details> accordion: keyboard and screen-reader friendly with no script. */
export function Faq() {
  const t = useT()
  return (
    <section id="faq" className="oc-section max-w-3xl scroll-mt-20" aria-labelledby="faq-title">
      <SectionHeading id="faq-title" kicker={t('faq.kicker')} title={t('faq.title')} center />
      <div className="oc-reveal divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface shadow-[var(--shadow-sm)]" data-testid="faq">
        {QUESTIONS.map((n) => (
          <details key={n} className="oc-faq group" name="oc-faq">
            <summary className="flex cursor-pointer items-center gap-4 px-6 py-5 text-start font-medium transition-colors hover:bg-raised/50">
              <span className="flex-1">{t(`faq.${n}.q` as MessageKey)}</span>
              <span className="oc-faq-chevron grid size-7 shrink-0 place-items-center rounded-full bg-raised text-muted transition-[transform,background-color,color] duration-300 group-open:bg-sun group-open:text-ink">
                <Plus className="size-4" aria-hidden />
              </span>
            </summary>
            <div className="oc-faq-body px-6 pb-6 text-[15px] leading-relaxed text-muted">{t(`faq.${n}.a` as MessageKey)}</div>
          </details>
        ))}
      </div>
    </section>
  )
}
