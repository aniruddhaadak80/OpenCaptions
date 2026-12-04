import { Keyboard, Languages, Search } from 'lucide-react'
import { THEME_ICON } from '../app/theme-icons'
import { MOD, setPaletteOpen } from '../app/palette'
import { setThemePref, THEME_PREFS, THEME_SWATCH, useThemePref, type ThemePref } from '../app/theme'
import { getLocale, LOCALES, setLocale, useT, type Locale, type MessageKey } from '../i18n'
import { setUi } from '../state/store'
import { cx } from '../lib/cx'
import { ChoiceMenu } from './Menu'
import { IconButton } from './ui'

export const REPO_URL = 'https://github.com/aniruddhaadak80/OpenCaptions'


/** Three-dot swatch of a theme's background, surface and accent. */
function Swatch({ pref }: { pref: ThemePref }) {
  if (pref === 'system')
    return (
      <span className="relative grid size-7 shrink-0 place-items-center overflow-hidden rounded-lg border border-line" aria-hidden>
        <span className="absolute inset-0 bg-[linear-gradient(135deg,#fafaf7_50%,#0b0b12_50%)]" />
      </span>
    )
  const [bg, surface, accent] = THEME_SWATCH[pref]
  return (
    <span className="grid size-7 shrink-0 place-items-center rounded-lg border border-line" style={{ background: bg }} aria-hidden>
      <span className="flex -space-x-1">
        <span className="size-2.5 rounded-full ring-1 ring-black/10" style={{ background: surface }} />
        <span className="size-2.5 rounded-full ring-1 ring-black/10" style={{ background: accent }} />
      </span>
    </span>
  )
}

/** Theme picker: system, dark, light and the moods. */
export function ThemeMenu() {
  const t = useT()
  const pref = useThemePref()
  const Icon = THEME_ICON[pref]
  const name = (p: ThemePref) => t(`theme.${p}` as MessageKey)
  return (
    <ChoiceMenu
      label={`${t('nav.themeMenu')}: ${name(pref)}`}
      title={t('nav.themeMenu')}
      value={pref}
      testId="theme-toggle"
      width="w-64"
      onChange={(v) => setThemePref(v)}
      options={THEME_PREFS.map((p) => ({ value: p, text: name(p), label: name(p), hint: t(`theme.${p}.d` as MessageKey), icon: <Swatch pref={p} /> }))}
      trigger={<Icon className="size-4" aria-hidden />}
    />
  )
}

/** UI language picker. Each language is written in its own script and tagged with its lang. */
export function LanguageMenu() {
  const t = useT()
  const loc = getLocale()
  return (
    <ChoiceMenu
      label={t('nav.language')}
      value={loc}
      testId="language-menu"
      width="w-56"
      onChange={(v) => void setLocale(v as Locale)}
      options={LOCALES.map((l) => ({ value: l.id, text: l.label, label: l.label, lang: l.tag, dir: l.dir }))}
      trigger={<Languages className="size-4" aria-hidden />}
    />
  )
}

/** Command palette trigger with its shortcut, sized for headers. */
export function PaletteButton({ className = 'inline-flex' }: { className?: string }) {
  const t = useT()
  return (
    <button
      type="button"
      onClick={() => setPaletteOpen(true)}
      aria-keyshortcuts="Control+K Meta+K"
      title={`${t('palette.title')} (${MOD}+K)`}
      data-testid="palette-trigger"
      className={cx(
        'h-9 items-center gap-2 whitespace-nowrap rounded-full border border-line bg-surface/60 ps-3 pe-1.5 text-[13px] text-muted transition-colors hover:border-line-strong hover:text-fg',
        className,
      )}
    >
      <Search className="size-3.5" aria-hidden />
      <span className="sr-only xl:not-sr-only">{t('palette.short')}</span>
      <kbd className="rounded-md border border-line bg-raised px-1.5 py-0.5 font-mono text-[10px] text-muted">{MOD} K</kbd>
    </button>
  )
}

/** Theme, language, shortcuts and GitHub — shared by landing and editor headers. */
export function TopControls({ showShortcuts = true, githubClassName }: { showShortcuts?: boolean; githubClassName?: string }) {
  const t = useT()
  return (
    <div className="flex items-center gap-0.5">
      <PaletteButton className="me-1 hidden md:inline-flex" />
      <LanguageMenu />
      <ThemeMenu />
      {showShortcuts && (
        <IconButton label={t('nav.shortcuts')} onClick={() => setUi({ dialog: 'shortcuts' })} className="hidden sm:inline-flex" aria-keyshortcuts="?">
          <Keyboard className="size-4" />
        </IconButton>
      )}
      <a
        href={REPO_URL}
        target="_blank"
        rel="noreferrer"
        aria-label={t('nav.github')}
        title={t('nav.github')}
        className={cx('inline-flex size-9 items-center justify-center rounded-full text-muted hover:bg-raised hover:text-fg', githubClassName)}
      >
        <GithubIcon className="size-4" />
      </a>
    </div>
  )
}

export function GithubIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M12 .5a11.5 11.5 0 0 0-3.64 22.42c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.53-1.33-1.29-1.69-1.29-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.71 1.26 3.37.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.42-2.7 5.39-5.26 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z" />
    </svg>
  )
}
