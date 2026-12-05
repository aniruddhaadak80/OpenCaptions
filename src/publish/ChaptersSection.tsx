import { useEffect, useId, useRef, useState } from 'react'
import { AlertTriangle, Check, Copy, ListOrdered, Loader2, X } from 'lucide-react'
import { useAi } from '../ai/store'
import { seek } from '../app/player'
import { Button, SectionLabel } from '../components/ui'
import type { EngineProgress } from '../engine/types'
import { useT, type MessageKey } from '../i18n'
import { useProject } from '../state/store'
import { useEdit } from '../app/useEdit'
import { describe, generateChapters } from './actions'
import { chapterIssues, chapterList, formatChapterTime, type Chapter } from './chapters'
import { setPublish, syncPublishProject, usePublish } from './store'
import { SourceBadge } from '../ai/ui/LlmCard'

export function CopyButton({ text, label, testId }: { text: string; label: string; testId?: string }) {
  const t = useT()
  const [done, setDone] = useState(false)
  return (
    <Button
      size="sm"
      variant="secondary"
      data-testid={testId}
      disabled={!text}
      onClick={() => {
        void navigator.clipboard
          ?.writeText(text)
          .then(() => {
            setDone(true)
            setTimeout(() => setDone(false), 1400)
          })
          .catch(() => undefined)
      }}
    >
      {done ? <Check className="size-3.5" /> : <Copy className="size-3.5" />} {done ? t('publish.copied') : label}
    </Button>
  )
}

/** Auto chapters + a YouTube description with timestamps (AI panel). */
export function ChaptersSection() {
  const t = useT()
  const projectId = useProject((p) => p.id)
  const hasWords = useProject((p) => p.words.length > 0)
  const llm = useAi((s) => s.llm)
  const llmDevice = useAi((s) => s.llmDevice)
  const chapters = usePublish((s) => (s.projectId === projectId ? s.chapters : null))
  const description = usePublish((s) => s.description)
  const summary = usePublish((s) => s.summary)
  const llmUsed = usePublish((s) => s.llmUsed)
  const edit = useEdit()
  const total = edit.editedDuration
  const [busy, setBusy] = useState<{ abort: AbortController; progress: EngineProgress | null } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const alive = useRef(true)
  const descId = useId()

  useEffect(() => {
    alive.current = true
    syncPublishProject(projectId)
    return () => {
      alive.current = false
    }
  }, [projectId])

  const run = async () => {
    const abort = new AbortController()
    setError(null)
    setBusy({ abort, progress: null })
    try {
      const res = await generateChapters({
        introTitle: t('publish.intro'),
        heading: t('publish.chaptersHeading'),
        llm: {
          enabled: llm,
          device: llmDevice,
          signal: abort.signal,
          onProgress: (progress) => alive.current && setBusy((b) => (b ? { ...b, progress } : b)),
        },
      })
      setPublish({ projectId, chapters: res.chapters, description: res.description, summary: res.summary, llmUsed: res.llmUsed })
    } catch (err) {
      if (alive.current && (err as Error).name !== 'AbortError') setError((err as Error).message)
    } finally {
      if (alive.current) setBusy(null)
    }
  }

  const rename = (i: number, title: string) => {
    if (!chapters) return
    const next = chapters.map((c, j) => (j === i ? { ...c, title } : c))
    setPublish({ chapters: next, description: describe(next, t('publish.chaptersHeading'), summary) })
  }

  const issues = chapters ? chapterIssues(chapters, total) : []
  const pct = busy?.progress ? Math.round(busy.progress.progress * 100) : null

  return (
    <section className="space-y-3" data-testid="chapters-section" aria-labelledby={`${descId}-h`}>
      <div id={`${descId}-h`}>
        <SectionLabel>{t('publish.chapters.title')}</SectionLabel>
      </div>
      <p className="text-xs text-muted">{t('publish.chapters.intro')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" disabled={!hasWords || !!busy} onClick={() => void run()} data-testid="chapters-generate">
          <ListOrdered className="size-4" /> {chapters ? t('publish.chapters.again') : t('publish.chapters.run')}
        </Button>
        {busy && (
          <span className="flex items-center gap-2 text-xs text-muted" role="status" data-testid="chapters-progress">
            <Loader2 className="size-4 animate-spin text-sun" aria-hidden />
            {busy.progress?.stage === 'download' && pct != null ? t('ai.stage.download', { pct: `${pct}%` }) : t('ai.stage.working')}
            <button type="button" className="text-muted hover:text-fg" onClick={() => busy.abort.abort()} aria-label={t('common.cancel')}>
              <X className="size-4" />
            </button>
          </span>
        )}
      </div>
      {error && <p className="rounded-lg bg-cut/10 px-3 py-2 text-xs text-cut">{error}</p>}

      {chapters && chapters.length > 0 && (
        <>
          {issues.length > 0 && (
            <p className="flex gap-2 rounded-lg bg-sun/10 px-3 py-2 text-xs" data-testid="chapters-warning">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-sun" aria-hidden />
              <span>{issues.map((i) => t(`publish.issue.${i}` as MessageKey)).join(' ')}</span>
            </p>
          )}
          <ol className="space-y-1.5" data-testid="chapters-list" aria-label={t('publish.chapters.title')}>
            {chapters.map((c: Chapter, i) => (
              <li key={`${c.start}-${i}`} className="flex items-center gap-2" data-testid="chapter">
                <button
                  type="button"
                  className="shrink-0 rounded-md bg-raised px-1.5 py-1 font-mono text-xs tabular-nums text-fg hover:bg-sun/20"
                  onClick={() => seek(c.sourceStart)}
                  aria-label={t('publish.chapters.seek', { time: formatChapterTime(c.start, total), title: c.title })}
                >
                  {formatChapterTime(c.start, total)}
                </button>
                <input
                  value={c.title}
                  maxLength={80}
                  onChange={(e) => rename(i, e.target.value)}
                  aria-label={t('publish.chapters.titleN', { n: i + 1 })}
                  className="h-8 min-w-0 flex-1 rounded-lg border border-line bg-raised px-2 text-sm outline-none focus:ring-2 focus:ring-sun/60"
                />
              </li>
            ))}
          </ol>
          <div className="flex flex-wrap gap-2">
            <CopyButton text={chapterList(chapters, total)} label={t('publish.copyChapters')} testId="chapters-copy" />
            <CopyButton text={description} label={t('publish.copyDescription')} testId="description-copy" />
          </div>
          <label htmlFor={descId} className="block text-[13px] text-muted">
            {t('publish.description')}
          </label>
          <textarea
            id={descId}
            value={description}
            onChange={(e) => setPublish({ description: e.target.value })}
            rows={8}
            data-testid="description-text"
            className="w-full rounded-xl border border-line bg-raised p-3 font-mono text-xs leading-relaxed outline-none focus:ring-2 focus:ring-sun/60"
          />
          <p className="flex items-center gap-2 text-[11px] text-muted">
            <SourceBadge source={llmUsed ? 'llm' : 'rules'} />
            <span>{t(llmUsed ? 'publish.llmNote' : 'publish.heuristicNote')}</span>
          </p>
        </>
      )}
      {chapters && chapters.length === 0 && <p className="text-xs text-muted">{t('publish.chapters.none')}</p>}
    </section>
  )
}
