import { Ban, Check, Cpu, HardDrive, ShieldCheck } from 'lucide-react'
import { useT, type MessageKey } from '../../i18n'
import { SectionHeading } from './Section'

/**
 * What crosses the network, shown as a request log. It lists only facts the app guarantees:
 * the app and the speech model are downloaded once; the video and transcript are never sent.
 */
const LOG: { what: MessageKey; where: MessageKey; ok: boolean }[] = [
  { what: 'privacy.log.app', where: 'privacy.log.once', ok: true },
  { what: 'privacy.log.model', where: 'privacy.log.cached', ok: true },
  { what: 'privacy.log.video', where: 'privacy.log.never', ok: false },
  { what: 'privacy.log.transcript', where: 'privacy.log.never', ok: false },
  { what: 'privacy.log.analytics', where: 'privacy.log.none', ok: false },
]

export function Privacy() {
  const t = useT()
  const points = [
    { icon: HardDrive, key: 'privacy.p1' },
    { icon: Cpu, key: 'privacy.p2' },
    { icon: ShieldCheck, key: 'privacy.p3' },
  ] as const
  return (
    <section id="privacy" className="oc-section scroll-mt-20" aria-labelledby="privacy-title">
      <div className="grid items-center gap-10 lg:grid-cols-2">
        <div>
          <SectionHeading id="privacy-title" kicker={t('privacy.kicker')} title={t('privacy.title')} lede={t('privacy.lede')} />
          <ul className="oc-reveal-stagger -mt-2 space-y-4">
            {points.map(({ icon: Icon, key }) => (
              <li key={key} className="flex gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-raised text-fg">
                  <Icon className="size-4" aria-hidden />
                </span>
                <span className="pt-1.5 text-[15px] leading-relaxed text-muted">{t(key)}</span>
              </li>
            ))}
          </ul>
        </div>
        <figure className="oc-reveal oc-tilt overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface shadow-[var(--shadow-lg)]" data-testid="privacy-log">
          <figcaption className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
            <span className="font-mono text-xs font-medium uppercase tracking-wider text-muted">{t('privacy.log.title')}</span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-ok/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-ok">
              <span className="size-1.5 rounded-full bg-ok" aria-hidden /> 0 B {t('privacy.log.sent')}
            </span>
          </figcaption>
          <ul className="divide-y divide-line font-mono text-[13px]">
            {LOG.map((r) => (
              <li key={r.what} className="flex items-center gap-3 px-5 py-3.5">
                <span className={`grid size-6 shrink-0 place-items-center rounded-full ${r.ok ? 'bg-ok/15 text-ok' : 'bg-cut/10 text-cut'}`}>
                  {r.ok ? <Check className="size-3.5" strokeWidth={3} aria-hidden /> : <Ban className="size-3.5" strokeWidth={2.5} aria-hidden />}
                </span>
                <span className="min-w-0 flex-1 truncate text-fg">{t(r.what)}</span>
                <span className={r.ok ? 'text-muted' : 'font-semibold text-cut'}>{t(r.where)}</span>
              </li>
            ))}
          </ul>
        </figure>
      </div>
    </section>
  )
}
