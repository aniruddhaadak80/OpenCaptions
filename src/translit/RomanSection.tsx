import { useMemo, useRef, useState, type FormEvent } from 'react'
import { BookA, Loader2, Plus, Trash2, X } from 'lucide-react'
import { useT } from '../i18n'
import { useProject } from '../state/store'
import { Button, Segmented, Toggle } from '../components/ui'
import type { EngineProgress } from '../engine/types'
import { codeSwitchStats, hasIndic, romanizeWord, scriptSettingsOf, type ScriptMode } from './index'
import { clearDict, removeSpelling, setSpelling, useSpellingDict } from './dictionary'
import { pendingModelWords, refineSpellingWithAi, setScriptAi, setScriptMode } from './actions'
import { XLIT_SIZE_MB } from './xlit-core'

const SAMPLE_WORDS = 8

/**
 * Caption script switch (Native / Roman) with a live before → after sample, optional AI
 * spelling (IndicXlit) and the user's spelling dictionary. Only shown for Bengali / Hindi
 * captions, or once Roman is on.
 */
export function RomanSection() {
  const t = useT()
  const words = useProject((p) => p.words)
  const language = useProject((p) => p.language)
  const subtitles = useProject((p) => p.subtitles)
  const captionScript = useProject((p) => p.captionScript)
  const settings = scriptSettingsOf({ captionScript })
  const dict = useSpellingDict()
  const [job, setJob] = useState<{ progress: EngineProgress | null; abort: AbortController } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [dictError, setDictError] = useState<string | null>(null)
  const fromRef = useRef<HTMLInputElement>(null)

  const stats = useMemo(() => codeSwitchStats(words.map((w) => w.text)), [words])
  const relevant =
    settings.mode === 'roman' || stats.indic > 0 || language === 'bn' || language === 'hi' || (subtitles ?? []).some((c) => hasIndic(c.text))
  const pending = useMemo(() => (settings.ai ? pendingModelWords({ words, subtitles, captionScript }).length : 0), [settings.ai, words, subtitles, captionScript])
  const sample = useMemo(() => {
    const native = words.filter((w) => !w.cut && hasIndic(w.text)).slice(0, SAMPLE_WORDS)
    if (!native.length) return null
    const opts = { userDict: dict, model: settings.ai ? settings.model : undefined, language }
    return { before: native.map((w) => w.text).join(' '), after: native.map((w) => romanizeWord(w.text, opts)).join(' ') }
  }, [words, dict, settings.ai, settings.model, language])
  const entries = useMemo(() => Object.entries(dict).sort((a, b) => a[0].localeCompare(b[0])), [dict])

  if (!relevant) return null

  const runAi = async () => {
    const abort = new AbortController()
    setError(null)
    setJob({ progress: null, abort })
    try {
      await refineSpellingWithAi((progress) => setJob((j) => (j ? { ...j, progress } : j)), abort.signal)
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError(t('roman.ai.error', { message: (e as Error).message }))
    } finally {
      setJob(null)
    }
  }

  const add = (e: FormEvent) => {
    e.preventDefault()
    if (!from.trim() || !to.trim()) return
    if (setSpelling(from, to)) {
      setFrom('')
      setTo('')
      setDictError(null)
      fromRef.current?.focus()
    } else setDictError(t('roman.dict.invalid'))
  }

  const pct = Math.round((job?.progress?.progress ?? 0) * 100)
  const stageText = !job?.progress
    ? t('roman.ai.working')
    : job.progress.stage === 'download'
      ? t('roman.ai.download', { pct })
      : job.progress.stage === 'load'
        ? t('roman.ai.load')
        : t('roman.ai.progress', { pct })

  return (
    <section className="space-y-3 rounded-2xl border border-line p-3" data-testid="roman-section" aria-labelledby="roman-title">
      <div className="flex items-center gap-2">
        <BookA className="size-4 text-sun" aria-hidden />
        <h3 id="roman-title" className="text-sm font-semibold">
          {t('roman.title')}
        </h3>
      </div>
      <Segmented<ScriptMode>
        label={t('roman.title')}
        value={settings.mode}
        onChange={setScriptMode}
        options={[
          { value: 'native', label: t('roman.native'), title: t('roman.native.title') },
          { value: 'roman', label: t('roman.roman'), title: t('roman.roman.title') },
        ]}
      />
      {settings.mode === 'native' && stats.indic > 0 && stats.latin >= Math.max(2, stats.indic * 0.15) && (
        <p className="rounded-lg bg-sun/15 px-3 py-2 text-xs text-fg" data-testid="roman-codeswitch">
          {t(stats.script === 'bn' ? 'roman.codeswitch.bn' : 'roman.codeswitch.hi')}
        </p>
      )}
      {sample && (
        <div className="space-y-1 rounded-lg bg-raised px-3 py-2 text-xs" data-testid="roman-sample">
          <p className="truncate text-muted" lang={stats.script ?? undefined}>
            {sample.before}
          </p>
          <p className="truncate font-medium" lang="en" data-testid="roman-sample-roman">
            → {sample.after}
          </p>
        </div>
      )}
      <p className="text-xs text-muted">{t('roman.hint')}</p>

      {settings.mode === 'roman' && (
        <>
          <Toggle
            label={t('roman.ai')}
            hint={t('roman.ai.hint', { mb: XLIT_SIZE_MB })}
            // On while the model downloads, so the switch answers the tap at once.
            checked={settings.ai || job !== null}
            onChange={(on) => {
              if (on) void runAi()
              else {
                job?.abort.abort()
                setScriptAi(false)
              }
            }}
          />
          {job && (
            <div className="flex items-center gap-3 rounded-xl border border-line px-3 py-2 text-xs" role="status" data-testid="roman-ai-progress">
              <Loader2 className="size-4 animate-spin text-sun" aria-hidden />
              <span className="flex-1 text-muted">{stageText}</span>
              <button type="button" className="text-muted hover:text-fg" onClick={() => job.abort.abort()} aria-label={t('common.cancel')}>
                <X className="size-4" />
              </button>
            </div>
          )}
          {settings.ai && !job && pending > 0 && (
            <Button size="sm" variant="ghost" onClick={() => void runAi()} data-testid="roman-ai-update">
              {t('roman.ai.update', { n: pending })}
            </Button>
          )}
          {error && (
            <p role="alert" className="rounded-lg bg-cut/10 px-3 py-2 text-xs text-cut">
              {error}
            </p>
          )}

          <details className="group rounded-xl border border-line px-3 py-2" data-testid="roman-dict">
            <summary className="cursor-pointer select-none text-xs font-medium">
              {t('roman.dict.title')} · {entries.length}
            </summary>
            <p className="mt-2 text-xs text-muted">{t('roman.dict.hint')}</p>
            <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={add}>
              <label className="min-w-0 flex-1 text-[11px] text-muted">
                {t('roman.dict.from')}
                <input
                  ref={fromRef}
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                  maxLength={64}
                  placeholder="क्या / ভালো / kya"
                  data-testid="roman-dict-from"
                  className="mt-1 h-9 w-full rounded-lg border border-line bg-raised px-2 text-sm text-fg outline-none focus:ring-2 focus:ring-sun/60"
                />
              </label>
              <label className="min-w-0 flex-1 text-[11px] text-muted">
                {t('roman.dict.to')}
                <input
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                  maxLength={64}
                  placeholder="kyaa / valo"
                  data-testid="roman-dict-to"
                  className="mt-1 h-9 w-full rounded-lg border border-line bg-raised px-2 text-sm text-fg outline-none focus:ring-2 focus:ring-sun/60"
                />
              </label>
              <Button type="submit" size="sm" disabled={!from.trim() || !to.trim()} data-testid="roman-dict-add">
                <Plus className="size-3.5" aria-hidden /> {t('roman.dict.add')}
              </Button>
            </form>
            {dictError && (
              <p role="alert" className="mt-2 text-xs text-cut">
                {dictError}
              </p>
            )}
            {entries.length > 0 && (
              <>
                <ul className="oc-scroll mt-2 max-h-48 space-y-1 overflow-y-auto" data-testid="roman-dict-list">
                  {entries.map(([k, v]) => (
                    <li key={k} className="flex items-center gap-2 rounded-lg bg-raised px-2 py-1 text-sm">
                      <span className="min-w-0 flex-1 truncate">
                        {k} <span className="text-muted">→</span> <strong className="font-semibold">{v}</strong>
                      </span>
                      <button
                        type="button"
                        className="grid size-7 place-items-center rounded-full text-muted hover:bg-cut/10 hover:text-cut"
                        aria-label={t('roman.dict.remove', { word: k })}
                        onClick={() => removeSpelling(k)}
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
                <Button
                  size="sm"
                  variant="ghost"
                  className="mt-2"
                  onClick={() => {
                    if (window.confirm(t('roman.dict.clearConfirm'))) clearDict()
                  }}
                >
                  {t('roman.dict.clear')}
                </Button>
              </>
            )}
          </details>
        </>
      )}
    </section>
  )
}
