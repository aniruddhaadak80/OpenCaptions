import { useEffect, useState } from 'react'
import { Download, WifiOff } from 'lucide-react'
import { getLocale, useT } from '../../i18n'
import { hrefOf, ROUTES, routeById } from '../../seo/routes'

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

/**
 * "Works offline" PWA badge for the hero. Says "ready offline" once a service worker controls the
 * page, and offers Install when the browser fires beforeinstallprompt (Chrome, Edge, Android).
 * Links to the privacy page section that explains offline use.
 */
export function OfflineBadge() {
  const t = useT()
  const [ready, setReady] = useState(false)
  const [install, setInstall] = useState<InstallPromptEvent | null>(null)

  useEffect(() => {
    const sw = typeof navigator !== 'undefined' && 'serviceWorker' in navigator ? navigator.serviceWorker : null
    const check = () => setReady(!!sw?.controller)
    check()
    sw?.addEventListener('controllerchange', check)
    const onPrompt = (e: Event) => {
      e.preventDefault()
      setInstall(e as InstallPromptEvent)
    }
    const onInstalled = () => setInstall(null)
    window.addEventListener('beforeinstallprompt', onPrompt)
    window.addEventListener('appinstalled', onInstalled)
    return () => {
      sw?.removeEventListener('controllerchange', check)
      window.removeEventListener('beforeinstallprompt', onPrompt)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [])

  const en = routeById('privacy')
  const privacy = hrefOf(ROUTES.find((r) => r.group === en.group && r.locale === getLocale()) ?? en, import.meta.env.BASE_URL)

  return (
    <div className="mt-4 inline-flex flex-wrap items-center gap-2" data-testid="offline-badge">
      <a
        href={`${privacy}#offline`}
        className="inline-flex items-center gap-2 rounded-full border border-line bg-surface/70 px-3 py-1.5 text-xs font-medium backdrop-blur transition-colors hover:border-fg/30"
      >
        <WifiOff className="size-3.5" aria-hidden />
        {t('pwa.badge')}
        <span className="text-muted">· {ready ? t('pwa.badgeReady') : t('pwa.badgeInstall')}</span>
        {ready && <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden />}
      </a>
      {install && (
        <button
          type="button"
          onClick={() => {
            void install.prompt()
            void install.userChoice.finally(() => setInstall(null))
          }}
          className="inline-flex items-center gap-1.5 rounded-full bg-fg px-3 py-1.5 text-xs font-semibold text-bg"
          data-testid="pwa-install"
        >
          <Download className="size-3.5" aria-hidden /> {t('pwa.install')}
        </button>
      )}
    </div>
  )
}
