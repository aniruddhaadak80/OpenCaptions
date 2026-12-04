import { Contrast, Monitor, Moon, MoonStar, Sun, Sunset, Waves } from 'lucide-react'
import type { ThemePref } from './theme'

/** One icon per theme choice, for the theme menu and the command palette. */
export const THEME_ICON: Record<ThemePref, typeof Moon> = { system: Monitor, dark: Moon, light: Sun, midnight: MoonStar, sunset: Sunset, ocean: Waves, contrast: Contrast }
