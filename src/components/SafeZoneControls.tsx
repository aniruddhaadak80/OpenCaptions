import { useId } from 'react'
import { ScanFace, Smartphone } from 'lucide-react'
import type { SafeZoneId } from '../captions/types'
import { autoPlaceWithToast, platformLabel, setSafeOverlay } from '../app/safe-zone-actions'
import { useT } from '../i18n'
import { PLATFORM_IDS } from '../render/safe-zones'
import { updateProject, useProject } from '../state/store'
import { cx } from '../lib/cx'

/**
 * Preview toolbar (top-right of the frame): safe-zone guide toggle, platform picker and Auto-place.
 * The guide is drawn by the preview only; exports never include it.
 */
export function SafeZoneControls({ portrait }: { portrait: boolean }) {
  const t = useT()
  const show = useProject((p) => p.brand.showSafeZone)
  const zone = useProject((p) => p.brand.safeZone)
  const selectId = useId()
  const base = 'pointer-events-auto inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium backdrop-blur transition-colors focus-visible:outline-none focus-visible:ring-2'
  // Pressed and idle colours are exclusive (no conflicting text-* classes), so contrast stays >= 4.5:1.
  const btn = cx(base, 'bg-black/70 text-white hover:bg-black/85 focus-visible:ring-sun')
  const btnOn = cx(base, 'bg-sun text-ink hover:bg-sun focus-visible:ring-white')
  if (!portrait) return null
  return (
    <div className="pointer-events-none absolute top-2 right-2 flex flex-col items-end gap-1.5" data-testid="safe-controls">
      <button
        type="button"
        className={show ? btnOn : btn}
        aria-pressed={show}
        onClick={() => setSafeOverlay(!show)}
        data-testid="safe-toggle"
        title={t('safe.toggle.d')}
      >
        <Smartphone className="size-3.5" aria-hidden />
        <span>{t('safe.toggle')}</span>
      </button>
      {show && (
        <>
          <label htmlFor={selectId} className="sr-only">
            {t('safe.platform')}
          </label>
          <select
            id={selectId}
            value={zone === 'none' ? 'universal' : zone}
            onChange={(e) => updateProject((p) => ({ ...p, brand: { ...p.brand, safeZone: e.target.value as SafeZoneId } }))}
            data-testid="safe-platform"
            className="pointer-events-auto h-8 rounded-full border-0 bg-black/70 px-2.5 text-xs font-medium text-white backdrop-blur focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sun"
          >
            {PLATFORM_IDS.map((id) => (
              <option key={id} value={id} className="bg-neutral-900 text-white">
                {platformLabel(t, id)}
              </option>
            ))}
          </select>
          <button type="button" className={btn} onClick={() => autoPlaceWithToast(t)} data-testid="safe-autoplace" title={t('safe.autoPlace.d')}>
            <ScanFace className="size-3.5" aria-hidden />
            <span>{t('safe.autoPlace')}</span>
          </button>
        </>
      )}
    </div>
  )
}
