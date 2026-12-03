import { WifiOff } from 'lucide-react'
import { useT } from '../../i18n'
import { Logo, Wordmark } from '../Logo'
import { REPO_URL } from '../TopControls'

export function Footer() {
  const t = useT()
  const cols: { title: string; links: { label: string; href: string; external?: boolean }[] }[] = [
    {
      title: t('footer.product'),
      links: [
        { label: t('footer.features'), href: '#features' },
        { label: t('footer.styles'), href: '#styles' },
        { label: t('footer.compare'), href: '#compare' },
        { label: t('footer.faq'), href: '#faq' },
      ],
    },
    {
      title: t('footer.resources'),
      links: [
        { label: 'GitHub', href: REPO_URL, external: true },
        { label: t('footer.selfHost'), href: `${REPO_URL}/blob/main/docs/SELF_HOSTING.md`, external: true },
        { label: t('footer.changelog'), href: `${REPO_URL}/blob/main/CHANGELOG.md`, external: true },
        { label: t('footer.issues'), href: `${REPO_URL}/issues`, external: true },
      ],
    },
    {
      title: t('footer.legal'),
      links: [
        { label: t('footer.license'), href: `${REPO_URL}/blob/main/LICENSE`, external: true },
        { label: t('footer.privacy'), href: '#faq' },
        { label: t('footer.security'), href: `${REPO_URL}/blob/main/SECURITY.md`, external: true },
      ],
    },
  ]
  return (
    <footer className="relative z-10 border-t border-line bg-surface/40">
      <div className="mx-auto grid max-w-7xl gap-10 px-5 py-14 md:grid-cols-[1.4fr_repeat(3,1fr)]">
        <div className="max-w-xs">
          <div className="flex items-center gap-2.5">
            <Logo size={28} />
            <Wordmark className="text-lg" />
          </div>
          <p className="mt-3 text-sm leading-relaxed text-muted">{t('footer.blurb')}</p>
          <p className="mt-4 inline-flex items-center gap-2 text-xs text-muted">
            <WifiOff className="size-3.5" aria-hidden /> {t('footer.offline')}
          </p>
        </div>
        {cols.map((c) => (
          <nav key={c.title} aria-label={c.title}>
            <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">{c.title}</h2>
            <ul className="mt-3 space-y-2 text-sm">
              {c.links.map((l) => (
                <li key={l.label}>
                  <a
                    href={l.href}
                    {...(l.external ? { target: '_blank', rel: 'noreferrer' } : {})}
                    className="text-fg/85 underline-offset-4 transition-colors hover:text-fg hover:underline hover:decoration-sun"
                  >
                    {l.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className="border-t border-line">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-2 px-5 py-5 text-xs text-muted sm:flex-row">
          <span>
            © 2026 · {t('footer.made')}{' '}
            <a className="text-fg underline decoration-sun underline-offset-4" href="https://github.com/aniruddhaadak80" target="_blank" rel="noreferrer">
              Aniruddha Adak
            </a>
          </span>
          <span>{t('footer.noTracking')}</span>
        </div>
      </div>
    </footer>
  )
}
