import { sanitizeBrand } from '../captions/brand-kits'
import type { BrandKit } from '../captions/types'

const KIT_KEY = 'oc:brand-kit'

/** The user's saved default brand kit (applied to new projects). */
export function loadSavedBrand(): BrandKit | null {
  try {
    const raw = localStorage.getItem(KIT_KEY)
    // localStorage is shared with every page on this origin: validate it like an imported file.
    return raw ? sanitizeBrand(JSON.parse(raw)) : null
  } catch {
    return null
  }
}

export function saveBrandKit(brand: BrandKit): void {
  try {
    localStorage.setItem(KIT_KEY, JSON.stringify({ ...brand, showSafeZone: false }))
  } catch {
    /* ignore */
  }
}
