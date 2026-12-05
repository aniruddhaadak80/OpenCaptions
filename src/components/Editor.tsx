import '../captions/fonts'
import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  Captions,
  Download,
  FileText,
  Pause,
  Play,
  Redo2,
  Save,
  Scissors,
  SkipBack,
  SkipForward,
  Undo2,
  Upload,
  Volume2,
  VolumeX,
  WandSparkles,
} from 'lucide-react'
import { closeProject, importCaptionFile } from '../app/actions'
import { getVideo, seekBy, togglePlay } from '../app/player'
import { useEditorShortcuts } from '../app/shortcuts'
import { useMediaQuery } from '../app/useMediaQuery'
import { useEdit } from '../app/useEdit'
import { languageName, useT, type MessageKey } from '../i18n'
import { formatTime } from '../lib/media'
import { onSaveStatus, type SaveStatus } from '../state/persist'
import { redo, setUi, undo, updateProject, useHistoryState, useProject, useUi, type UiState } from '../state/store'
import { ExportDialog } from './ExportDialog'
import { SaveProjectDialog } from './SaveProjectDialog'
import { Logo } from './Logo'
import { AiPanel } from './panels/AiPanel'
import { BrandPanel } from './panels/BrandPanel'
import { CutsPanel } from './panels/CutsPanel'
import { AudioPanel } from '../audio/ui/AudioPanel'
import { FormatPanel } from './panels/FormatPanel'
import { StylePanel } from './panels/StylePanel'
import { BrollPanel } from './panels/BrollPanel'
import { DubPanel } from '../dub/ui/DubPanel'
import { Preview } from './Preview'
import { ShortcutsDialog } from './ShortcutsDialog'
import { Timeline } from './Timeline'
import { LanguageMenu, ThemeMenu, TopControls } from './TopControls'
import { TranscribeDialog } from './TranscribeDialog'
import { TranscriptEditor } from './TranscriptEditor'
import { TextEditPanel } from '../textedit/TextEditPanel'
import { ScriptDialog } from '../script-align/ScriptDialog'
import { useTranscriptMode } from '../textedit/mode'
import { Onboarding } from './Onboarding'
import { MobileEditor } from './layout/MobileEditor'
import { PANEL_ICONS } from './layout/panel-icons'
import { Button, IconButton } from './ui'
import { cx } from '../lib/cx'

type Panel = UiState['panel']
const PANELS: Panel[] = ['style', 'brand', 'format', 'cuts', 'ai', 'audio', 'broll', 'dub']

export function Editor() {
  const t = useT()
  useEditorShortcuts()
  const panel = useUi((s) => s.panel)
  const desktop = useMediaQuery('(min-width: 1024px)')
  const [skipCuts, setSkipCuts] = useState(true)
  const importRef = useRef<HTMLInputElement>(null)
  const [importError, setImportError] = useState<string | null>(null)

  const onImport = () => importRef.current?.click()
  const onTranscribe = () => setUi({ dialog: 'transcribe' })

  const panelBody = (p: Panel) =>
    p === 'style' ? (
      <StylePanel />
    ) : p === 'brand' ? (
      <BrandPanel />
    ) : p === 'format' ? (
      <FormatPanel />
    ) : p === 'cuts' ? (
      <CutsPanel />
    ) : p === 'audio' ? (
      <AudioPanel />
    ) : p === 'broll' ? (
      <BrollPanel />
    ) : p === 'dub' ? (
      <DubPanel />
    ) : (
      <AiPanel />
    )

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-bg">
      <TopBar />
      <input
        ref={importRef}
        type="file"
        accept=".srt,.vtt,.ass,.ssa,.json"
        className="hidden"
        data-testid="import-captions"
        onChange={async (e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (!f) return
          try {
            setImportError(null)
            await importCaptionFile(f)
          } catch (err) {
            setImportError((err as Error).message)
          }
        }}
      />
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Left: style/brand/format/cuts (desktop) */}
        {desktop && (
          <aside className="flex w-[340px] shrink-0 flex-col border-e border-line bg-surface/40" aria-label={t('editor.designPanels')} data-tour="panels">
            <PanelTabs value={panel} onChange={(p) => setUi({ panel: p })} />
            <div className="oc-scroll min-h-0 flex-1 overflow-y-auto p-4">{panelBody(panel)}</div>
          </aside>
        )}

        {/* Center: preview */}
        <main className="relative flex min-h-0 min-w-0 flex-col max-lg:h-[46dvh] max-lg:shrink-0 lg:flex-1">
          <div className="pointer-events-none absolute inset-0 overflow-hidden">
            <div className="oc-glow absolute inset-x-0 top-1/4 mx-auto size-[60%] rounded-full bg-glow-a blur-[120px]" />
          </div>
          <div className="relative flex min-h-0 flex-1 flex-col p-3 sm:p-6">
            <Preview skipCuts={skipCuts} />
          </div>
          <PlayerBar skipCuts={skipCuts} setSkipCuts={setSkipCuts} />
          <Timeline />
        </main>

        {/* Right: transcript (desktop) */}
        {desktop ? (
          <aside className="flex w-[380px] shrink-0 flex-col border-s border-line bg-surface/40" aria-label={t('editor.transcript')} data-tour="transcript">
            <TranscriptHeader onImport={onImport} onTranscribe={onTranscribe} />
            {importError && <p className="mx-4 rounded-lg bg-cut/10 px-3 py-2 text-xs text-cut">{importError}</p>}
            <div className="min-h-0 flex-1">
              <TranscriptBody onImport={onImport} onTranscribe={onTranscribe} />
            </div>
          </aside>
        ) : (
          <MobileEditor
            panelBody={panelBody}
            transcript={
              <div className="flex h-full flex-col">
                <TranscriptHeader onImport={onImport} onTranscribe={onTranscribe} />
                {importError && <p className="mx-4 rounded-lg bg-cut/10 px-3 py-2 text-xs text-cut">{importError}</p>}
                <div className="min-h-0 flex-1">
                  <TranscriptBody onImport={onImport} onTranscribe={onTranscribe} />
                </div>
              </div>
            }
          />
        )}
      </div>
      <TranscribeDialog />
      <ScriptDialog />
      <ExportDialog />
      <SaveProjectDialog />
      <ShortcutsDialog />
      <Onboarding />
    </div>
  )
}

function PanelTabs({ value, onChange }: { value: Panel; onChange: (p: Panel) => void }) {
  const t = useT()
  return (
    <div className="grid grid-cols-7 gap-0.5 border-b border-line p-1.5" role="tablist" aria-label={t('editor.panels')}>
      {PANELS.map((p, i) => {
        const Icon = PANEL_ICONS[p]
        const active = value === p
        return (
          <button
            key={p}
            type="button"
            role="tab"
            aria-selected={active}
            title={`${t(`editor.panel.${p}` as MessageKey)} (${i + 1})`}
            data-testid={`panel-${p}`}
            onClick={() => onChange(p)}
            className={cx(
              'group relative flex min-w-0 flex-col items-center gap-1 rounded-xl px-0.5 pb-1.5 pt-2 text-[11px] font-medium transition-colors',
              active ? 'bg-raised text-fg' : 'text-muted hover:bg-raised/60 hover:text-fg',
            )}
          >
            <Icon className={cx('size-4 transition-transform duration-200', active ? 'text-fg' : 'group-hover:-translate-y-px')} aria-hidden />
            <span className="max-w-full truncate">{t(`editor.panel.${p}` as MessageKey)}</span>
            <span
              aria-hidden
              className={cx('absolute inset-x-3 -bottom-[7px] h-0.5 rounded-full bg-sun transition-opacity duration-200', active ? 'opacity-100' : 'opacity-0')}
            />
          </button>
        )
      })}
    </div>
  )
}

function TranscriptBody({ onImport, onTranscribe }: { onImport: () => void; onTranscribe: () => void }) {
  const [mode] = useTranscriptMode()
  const hasWords = useProject((p) => p.words.length > 0)
  return mode === 'text' && hasWords ? <TextEditPanel /> : <TranscriptEditor onImport={onImport} onTranscribe={onTranscribe} />
}

function TranscriptHeader({ onImport, onTranscribe }: { onImport: () => void; onTranscribe: () => void }) {
  const t = useT()
  const count = useProject((p) => p.words.length)
  const lang = useProject((p) => p.language)
  return (
    // Long titles ("Transcripción", "டிரான்ஸ்கிரிப்ட்") must not push the buttons out of the
    // 380px column: the title and word-count chip shrink and truncate, the controls never do.
    <div className="flex min-w-0 items-center gap-2 border-b border-line ps-4 pe-2 py-2.5">
      <Captions className="size-4 shrink-0 text-brand" aria-hidden />
      <span className="min-w-0 shrink-[0.25] truncate whitespace-nowrap text-sm font-semibold">{t('editor.transcript')}</span>
      {count > 0 && (
        <span
          className="min-w-0 shrink-[4] truncate whitespace-nowrap rounded-full bg-raised px-2 py-0.5 font-mono text-[10px] text-muted"
          title={`${t('editor.words', { count })}${lang ? ` · ${languageName(lang)}` : ''}`}
        >
          {t('editor.words', { count })}
          {lang ? ` · ${languageName(lang)}` : ''}
        </span>
      )}
      <div className="ms-auto flex shrink-0 items-center">
        {count > 0 && <TranscriptModeSwitch />}
        {count > 0 && (
          <IconButton label={t('script.open')} onClick={() => setUi({ dialog: 'script' })} data-testid="open-script">
            <FileText className="size-4" />
          </IconButton>
        )}
        <IconButton label={t('editor.import')} onClick={onImport} data-testid="transcript-import">
          <Upload className="size-4" />
        </IconButton>
        {count > 0 && (
          <IconButton label={t('editor.retranscribe')} onClick={onTranscribe} data-testid="transcript-retranscribe">
            <WandSparkles className="size-4" />
          </IconButton>
        )}
      </div>
    </div>
  )
}

function TranscriptModeSwitch() {
  const t = useT()
  const [mode, setMode] = useTranscriptMode()
  return (
    <div className="me-1 flex shrink-0 whitespace-nowrap rounded-full bg-raised p-0.5 text-[11px] font-medium" role="group" aria-label={t('editor.transcript')}>
      {(['words', 'text'] as const).map((m) => (
        <button
          key={m}
          type="button"
          aria-pressed={mode === m}
          data-testid={`transcript-mode-${m}`}
          onClick={() => setMode(m)}
          className={cx('whitespace-nowrap rounded-full px-2 py-0.5 transition-colors', mode === m ? 'bg-fg text-bg' : 'text-muted hover:text-fg')}
        >
          {t(m === 'words' ? 'textedit.mode.words' : 'textedit.mode.text')}
        </button>
      ))}
    </div>
  )
}

function TopBar() {
  const t = useT()
  const name = useProject((p) => p.name)
  const { canUndo, canRedo } = useHistoryState()
  const [status, setStatus] = useState<SaveStatus>('idle')
  useEffect(() => onSaveStatus(setStatus), [])
  return (
    <header className="relative flex h-14 shrink-0 items-center gap-2 border-b border-line bg-surface/80 px-2 backdrop-blur-xl backdrop-saturate-150 sm:px-3">
      <IconButton label={t('nav.home')} onClick={closeProject}>
        <ArrowLeft className="size-4" />
      </IconButton>
      <Logo size={26} className="hidden shrink-0 sm:block" />
      <h1 className="sr-only">{name || 'OpenCaptions'}</h1>
      <input
        aria-label={t('editor.projectName')}
        value={name}
        onChange={(e) => updateProject((p) => ({ ...p, name: e.target.value }), { key: 'name' })}
        className="min-w-0 max-w-56 flex-1 truncate rounded-lg bg-transparent px-2 py-1 font-display text-[15px] font-semibold outline-none hover:bg-raised focus:bg-raised"
      />
      <span className="hidden items-center gap-1.5 font-mono text-[10px] text-muted md:inline-flex" aria-live="polite">
        {status !== 'idle' && (
          <span className={cx('size-1.5 rounded-full', status === 'saving' ? 'animate-pulse bg-sun' : 'bg-ok')} aria-hidden />
        )}
        {status === 'saving' ? t('common.saving') : status === 'saved' ? t('common.saved') : ''}
      </span>
      <div className="ms-auto flex items-center gap-0.5">
        <IconButton label={t('common.undo')} onClick={undo} disabled={!canUndo}>
          <Undo2 className="size-4" />
        </IconButton>
        <IconButton label={t('common.redo')} onClick={redo} disabled={!canRedo}>
          <Redo2 className="size-4" />
        </IconButton>
        <IconButton label={t('projfile.save')} onClick={() => setUi({ dialog: 'project' })} data-testid="open-save-project">
          <Save className="size-4" />
        </IconButton>
        <div className="mx-1 hidden h-5 w-px bg-line-strong sm:block" />
        <div className="hidden sm:block">
          <TopControls />
        </div>
        {/* Phones: the language and theme menus stay reachable (no Ctrl+K on a touch keyboard). */}
        <div className="flex sm:hidden">
          <LanguageMenu />
          <ThemeMenu />
        </div>
        <Button
          variant="primary"
          size="md"
          className="ms-1"
          onClick={() => setUi({ dialog: 'export' })}
          aria-label={t('editor.export')}
          data-testid="open-export"
          aria-keyshortcuts="Control+E Meta+E"
          data-tour="export"
        >
          <Download className="size-4" />
          <span className="hidden sm:inline">{t('editor.export')}</span>
        </Button>
      </div>
    </header>
  )
}

function PlayerBar({ skipCuts, setSkipCuts }: { skipCuts: boolean; setSkipCuts: (v: boolean) => void }) {
  const t = useT()
  const playing = useUi((s) => s.playing)
  const time = useUi((s) => Math.floor(s.time * 10) / 10)
  const duration = useProject((p) => p.media?.duration ?? 0)
  const edit = useEdit()
  const [muted, setMuted] = useState(false)
  // Media transport reads left-to-right in every language (back, play, forward, time running
  // rightwards), so the bar stays LTR even when the page is Arabic or Urdu.
  return (
    <div dir="ltr" data-testid="player-bar" className="relative flex items-center gap-1 px-3 pb-2 sm:px-6">
      <IconButton label={t('player.back')} onClick={() => seekBy(-1)}>
        <SkipBack className="size-4" />
      </IconButton>
      <button
        type="button"
        onClick={togglePlay}
        aria-label={playing ? t('player.pause') : t('player.play')}
        data-testid="play-toggle"
        aria-keyshortcuts="Space K"
        className="grid size-11 place-items-center rounded-full bg-fg text-bg shadow-[var(--shadow-md)] ring-4 ring-fg/10 transition-transform hover:scale-105 active:scale-95"
      >
        {playing ? <Pause className="size-5 fill-current" /> : <Play className="ms-0.5 size-5 fill-current" />}
      </button>
      <IconButton label={t('player.forward')} onClick={() => seekBy(1)}>
        <SkipForward className="size-4" />
      </IconButton>
      <div className="ms-2 font-mono text-xs tabular-nums text-muted">
        <span className="text-fg">{formatTime(time, true)}</span> / {formatTime(duration)}
      </div>
      <div className="ms-auto flex items-center gap-1">
        {edit.removed.length > 0 && (
          <button
            type="button"
            onClick={() => setSkipCuts(!skipCuts)}
            aria-pressed={skipCuts}
            title={t('player.skipCuts')}
            className={cx(
              'flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors',
              skipCuts ? 'bg-cut/15 text-cut' : 'text-muted hover:bg-raised',
            )}
          >
            <Scissors className="size-3.5" />
            <span className="hidden sm:inline">{formatTime(edit.editedDuration, true)}</span>
          </button>
        )}
        <IconButton
          label={muted ? t('player.unmute') : t('player.mute')}
          onClick={() => {
            const v = getVideo()
            if (v) v.muted = !v.muted
            setMuted(!muted)
          }}
        >
          {muted ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
        </IconButton>
      </div>
    </div>
  )
}
