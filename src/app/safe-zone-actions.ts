import type { SafeZoneId } from '../captions/types'
import type { useT } from '../i18n'
import { PLATFORM_ZONES } from '../render/safe-zones'
import { getProject, undo, updateProject } from '../state/store'
import { runAutoPlace } from './auto-place'
import { toast } from './toast'

type T = ReturnType<typeof useT>

/** Short label for pickers; `long` names all three platforms for the all-platforms box (messages). */
export const platformLabel = (t: T, id: SafeZoneId, long = false) =>
  id === 'universal' ? t(long ? 'safe.universal.name' : 'safe.universal') : id === 'none' ? t('common.none') : PLATFORM_ZONES[id].label

/** Show or hide the safe-zone guide (switching "none" to the all-platforms box). Not an undo step. */
export function setSafeOverlay(on: boolean): void {
  updateProject((p) => ({ ...p, brand: { ...p.brand, showSafeZone: on, safeZone: on && p.brand.safeZone === 'none' ? 'universal' : p.brand.safeZone } }), { undoable: false })
}

/** Run Auto-place and report what happened in a toast (with Undo). */
export function autoPlaceWithToast(t: T): void {
  const r = runAutoPlace()
  if (r.notPortrait) {
    toast(t('safe.portraitOnly'))
    return
  }
  const platform = platformLabel(t, getProject()?.brand.safeZone ?? 'universal', true)
  if (!r.moved) {
    toast(t('safe.alreadyClear', { platform }), { kind: 'success' })
    return
  }
  const msg = t(r.faces ? 'safe.placedFaces' : 'safe.placed', { platform })
  toast(r.faces ? msg : `${msg} ${t('safe.noFaces')}`, { kind: 'success', action: { label: t('common.undo'), run: undo } })
}

