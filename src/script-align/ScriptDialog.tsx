import { useId, useRef, useState } from 'react'
import { FileText, Undo2, WandSparkles } from 'lucide-react'
import { useT } from '../i18n'
import { getProject, setUi, undo, useProject, useUi } from '../state/store'
import { toast } from '../app/toast'
import { Button, Dialog, Toggle } from '../components/ui'
import { applyScript, clearScriptMarks, MAX_SCRIPT_CHARS, saveScriptDraft, scriptDraft, scriptMarkCounts } from './actions'
import type { AlignStats } from './align'

const FONT_FOR: Record<string, string> = {
  bn: "'Noto Sans Bengali', system-ui, sans-serif",
  hi: "'Noto Sans Devanagari', system-ui, sans-serif",
  mr: "'Noto Sans Devanagari', system-ui, sans-serif",
  ne: "'Noto Sans Devanagari', system-ui, sans-serif",
}

/** "Paste your script": align a known script to the transcript's word timings. */
export function ScriptDialog() {
  const t = useT()
  const open = useUi((s) => s.dialog === 'script')
  return (
    <Dialog open={open} onClose={() => setUi({ dialog: null })} title={t('script.title')} wide>
      <ScriptBody />
    </Dialog>
  )
}

/** Mounted each time the dialog opens (Dialog renders its children only while open). */
function ScriptBody() {
  const t = useT()
  const hasWords = useProject((p) => p.words.length > 0)
  const words = useProject((p) => p.words)
  const language = useProject((p) => p.language)
  const projectId = useProject((p) => p.id)
  const savedOnProject = useProject((p) => p.script)
  const saved = scriptDraft(projectId) ?? savedOnProject
  // Start from the last script used in this project.
  const [text, setText] = useState(saved?.text ?? '')
  const [lineBreaks, setLineBreaks] = useState(!!saved?.lineBreaks)
  const [busy, setBusy] = useState(false)
  const [stats, setStats] = useState<AlignStats | null>(null)
  const [error, setError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const areaId = useId()
  const hintId = useId()

  const close = () => setUi({ dialog: null })
  const marks = scriptMarkCounts(words)

  const align = () => {
    if (!text.trim()) {
      setError(t('script.empty'))
      return
    }
    setError(null)
    setBusy(true)
    // Let the busy state paint before the (synchronous) alignment runs.
    setTimeout(() => {
      try {
        const s = applyScript(text, { lineBreaks })
        setStats(s)
        if (s) toast(t('script.applied', { count: s.matched + s.substituted + s.inserted }), { kind: 'success', action: { label: t('common.undo'), run: undo } })
      } catch (e) {
        setError((e as Error).message)
      } finally {
        setBusy(false)
      }
    }, 30)
  }

  const lang = (language ?? '').split('-')[0]
  const pct = stats && stats.scriptTokens ? Math.round(stats.coverage * 100) : 0

  return (
    <>
      {!hasWords ? (
        <div className="space-y-4">
          <p className="text-sm text-muted">{t('script.needWords')}</p>
          <Button variant="primary" onClick={() => setUi({ dialog: 'transcribe' })}>
            <WandSparkles className="size-4" /> {t('editor.transcribe')}
          </Button>
        </div>
      ) : stats ? (
        <div className="space-y-4" data-testid="script-result" aria-live="polite">
          <p className="text-sm">{t('script.result', { matched: stats.matched, total: stats.scriptTokens, pct })}</p>
          <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
            {(
              [
                ['matched', stats.matched],
                ['substituted', stats.substituted],
                ['inserted', stats.inserted],
                ['adlibs', stats.adlibs],
                ['skipped', stats.skipped],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="rounded-xl border border-line bg-raised px-3 py-2" data-testid={`script-stat-${k}`}>
                <dt className="text-[11px] text-muted">{t(`script.stat.${k}`)}</dt>
                <dd className="font-mono text-base font-semibold tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
          {stats.scriptTokens > 0 && stats.coverage < 0.5 && (
            <p className="rounded-lg bg-cut/10 px-3 py-2 text-xs text-cut" role="alert">
              {t('script.lowCoverage', { pct })}
            </p>
          )}
          <p className="text-xs text-muted">{t('script.reviewHint')}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="ghost"
              data-testid="script-undo"
              onClick={() => {
                undo()
                setStats(null)
              }}
            >
              <Undo2 className="size-4" /> {t('script.undo')}
            </Button>
            {marks.low + marks.adlib > 0 && (
              <Button variant="ghost" onClick={clearScriptMarks} data-testid="script-clear-marks">
                {t('script.clearMarks')}
              </Button>
            )}
            <Button variant="primary" className="ml-auto" onClick={close} data-testid="script-done">
              {t('script.done')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <p id={hintId} className="text-sm text-muted">
            {t('script.intro')}
          </p>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor={areaId} className="text-[13px] font-medium">
                {t('script.label')}
              </label>
              <button type="button" className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs text-muted hover:bg-raised hover:text-fg" onClick={() => fileRef.current?.click()}>
                <FileText className="size-3.5" /> {t('script.loadFile')}
              </button>
              <input
                ref={fileRef}
                type="file"
                accept=".txt,.md,text/plain,text/markdown"
                className="hidden"
                data-testid="script-file"
                onChange={async (e) => {
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  if (!f) return
                  if (f.size > MAX_SCRIPT_CHARS * 4) {
                    setError(t('script.tooLarge'))
                    return
                  }
                  setError(null)
                  setText((await f.text()).slice(0, MAX_SCRIPT_CHARS))
                }}
              />
            </div>
            <textarea
              id={areaId}
              data-testid="script-input"
              aria-describedby={hintId}
              value={text}
              maxLength={MAX_SCRIPT_CHARS}
              onChange={(e) => {
                setText(e.target.value)
                saveScriptDraft(projectId, e.target.value, lineBreaks)
              }}
              onKeyDown={(e) => {
                e.stopPropagation()
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) align()
              }}
              placeholder={t('script.placeholder')}
              dir="auto"
              lang={lang || undefined}
              spellCheck={false}
              rows={9}
              className="oc-scroll w-full resize-y rounded-2xl border border-line bg-raised px-3 py-2.5 text-[15px] leading-relaxed text-fg outline-none placeholder:text-muted focus-visible:ring-2 focus-visible:ring-sun"
              style={FONT_FOR[lang] ? { fontFamily: FONT_FOR[lang] } : undefined}
            />
            <div className="text-right font-mono text-[11px] text-muted tabular-nums">{t('script.wordCount', { count: text.trim() ? text.trim().split(/\s+/).length : 0 })}</div>
          </div>
          <Toggle
            label={t('script.lineBreaks')}
            hint={t('script.lineBreaks.d')}
            checked={lineBreaks}
            onChange={(v) => {
              setLineBreaks(v)
              saveScriptDraft(projectId, text, v)
            }}
          />
          {error && (
            <p className="rounded-lg bg-cut/10 px-3 py-2 text-xs text-cut" role="alert">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={close}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" onClick={align} disabled={busy || !getProject()} data-testid="script-align" aria-busy={busy}>
              <WandSparkles className="size-4" /> {busy ? t('script.aligning') : t('script.align')}
            </Button>
          </div>
        </div>
      )}
    </>
  )
}
