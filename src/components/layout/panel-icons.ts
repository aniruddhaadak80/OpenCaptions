import { AudioLines, Crop, Film, Mic2, Palette, Scissors, Sparkles, Type } from 'lucide-react'
import type { UiState } from '../../state/store'

/** One icon per design panel, shared by the desktop tab strip and the phone tab bar. */
export const PANEL_ICONS: Record<UiState['panel'], typeof Type> = {
  style: Type,
  brand: Palette,
  format: Crop,
  cuts: Scissors,
  ai: Sparkles,
  audio: AudioLines,
  broll: Film,
  dub: Mic2,
}
