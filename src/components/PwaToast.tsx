import { useEffect, useState } from 'react'
import { useT } from '../i18n'
import { Button } from './ui'

/** Registers the service worker and surfaces offline-ready / update notices. */
export function PwaToast() {
  const t = useT()
  const [state, setState] = useState<null | 'offline' | 'update'>(null)
  const [update, setUpdate] = useState<null | (() => void)>(null)

  useEffect(() => {
    if (import.meta.env.DEV || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
    let cancelled = false
    import('virtual:pwa-register')
      .then(({ registerSW }) => {
        if (cancelled) return
        const updateSW = registerSW({
          onOfflineReady: () => setState('offline'),
          onNeedRefresh: () => {
            setUpdate(() => () => void updateSW(true))
            setState('update')
          },
        })
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (state !== 'offline') return
    const id = setTimeout(() => setState(null), 4000)
    return () => clearTimeout(id)
  }, [state])

  if (!state) return null
  return (
    <div
      role="status"
      data-testid="pwa-toast"
      // Phones: bottom-centre above the editor tab bar, so it never sits over the hero headline or the tabs.
      // sm+: top-right under the header, clear of the timeline and export controls.
      className={`fixed inset-x-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-50 mx-auto flex w-fit max-w-[calc(100%-1.5rem)] items-center gap-3 rounded-full border border-line bg-surface px-4 py-2 text-sm shadow-2xl animate-rise sm:inset-x-auto sm:bottom-auto sm:top-16 sm:end-4 sm:mx-0 ${state === 'offline' ? 'pointer-events-none' : ''}`}
    >
      <span className="size-2 rounded-full bg-ok" aria-hidden />
      {state === 'offline' ? t('pwa.offline') : t('pwa.update')}
      {state === 'update' && update && (
        <Button size="sm" variant="primary" onClick={update}>
          {t('pwa.reload')}
        </Button>
      )}
    </div>
  )
}
