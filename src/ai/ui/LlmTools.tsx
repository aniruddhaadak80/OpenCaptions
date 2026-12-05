import { useState } from 'react'
import { BookOpen, Check, Copy, SpellCheck2, X } from 'lucide-react'
import { useT } from '../../i18n'
import { Button, SectionLabel } from '../../components/ui'
import { seek } from '../../app/player'
import { useProject } from '../../state/store'
import { applyFix, captionTarget, generateAiChapters, proposeFix, type ChapterResult, type FixProposal } from '../llm/actions'
import { chapterStamp, chapterText } from '../llm/chapters'
import { SourceBadge } from './LlmCard'
import type { RunFn } from './types'

/** Chapters with topic-shift boundaries and (LLM-)named titles, ready for a YouTube description. */
export function ChaptersTools({ busy, run, onNote }: { busy: boolean; run: RunFn; onNote: (s: string) => void }) {
  const t = useT()
  const hasWords = useProject((p) => p.words.length > 0)
  const projectId = useProject((p) => p.id)
  const [result, setResult] = useState<(ChapterResult & { projectId: string }) | null>(null)
  const shown = result && result.projectId === projectId ? result : null
  const total = shown?.chapters.at(-1)?.start ?? 0
  return (
    <section className="space-y-3" data-testid="llm-chapters">
      <SectionLabel>{t('llm.chapters.title')}</SectionLabel>
      <p className="text-xs text-muted">{t('llm.chapters.intro')}</p>
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={!hasWords || busy}
          data-testid="llm-chapters-run"
          onClick={async () => {
            const r = await run('chapters', (l) => generateAiChapters(l))
            if (!r) return
            setResult({ ...r, projectId })
            if (!r.chapters.length) onNote(t('llm.chapters.none'))
          }}
        >
          <BookOpen className="size-4" /> {t('llm.chapters.run')}
        </Button>
        {shown && shown.chapters.length > 0 && (
          <Button
            variant="ghost"
            data-testid="llm-chapters-copy"
            onClick={() => {
              void navigator.clipboard?.writeText(chapterText(shown.chapters)).then(() => onNote(t('llm.chapters.copied')))
            }}
          >
            <Copy className="size-4" /> {t('llm.chapters.copy')}
          </Button>
        )}
      </div>
      {shown && shown.chapters.length > 0 && (
        <ol className="space-y-1 rounded-xl border border-line p-2 text-sm" data-testid="llm-chapter-list">
          {shown.chapters.map((c) => (
            <li key={`${c.start}-${c.sourceStart}`} className="flex items-baseline gap-2">
              <button
                type="button"
                className="font-mono text-xs tabular-nums text-muted underline-offset-2 hover:text-fg hover:underline"
                aria-label={t('llm.chapters.seek', { time: chapterStamp(c.start, total) })}
                onClick={() => seek(c.sourceStart)}
              >
                {chapterStamp(c.start, total)}
              </button>
              <span className="min-w-0 flex-1" data-testid="llm-chapter-title">
                {c.title}
              </span>
            </li>
          ))}
          <li className="flex justify-end pt-1">
            <SourceBadge source={shown.source} />
          </li>
        </ol>
      )}
    </section>
  )
}

/** "Fix this caption": suggest a cleaned-up sentence, preview before / after, apply as one undo step. */
export function FixCaptionTools({ busy, run, onNote }: { busy: boolean; run: RunFn; onNote: (s: string) => void }) {
  const t = useT()
  const hasWords = useProject((p) => p.words.length > 0)
  const [proposal, setProposal] = useState<FixProposal | null>(null)
  return (
    <section className="space-y-3" data-testid="llm-fix">
      <SectionLabel>{t('llm.fix.title')}</SectionLabel>
      <p className="text-xs text-muted">{t('llm.fix.intro')}</p>
      <Button
        disabled={!hasWords || busy}
        data-testid="llm-fix-run"
        onClick={async () => {
          const target = captionTarget()
          if (!target) {
            onNote(t('llm.fix.none'))
            return
          }
          const p = await run('fix', (l) => proposeFix(target, l))
          if (!p) return
          if (p.fixed.trim() === target.text.trim()) {
            setProposal(null)
            onNote(t('llm.fix.same'))
          } else setProposal(p)
        }}
      >
        <SpellCheck2 className="size-4" /> {t('llm.fix.run')}
      </Button>
      {proposal && (
        <div className="space-y-2 rounded-xl border border-line p-3 text-sm" data-testid="llm-fix-preview">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wide text-muted">{t('llm.fix.before')}</div>
            <p className="text-muted line-through decoration-cut/60" data-testid="llm-fix-before">
              {proposal.target.text}
            </p>
          </div>
          <div>
            <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-muted">
              {t('llm.fix.after')} <SourceBadge source={proposal.source} />
            </div>
            <p data-testid="llm-fix-after">{proposal.fixed}</p>
          </div>
          <div className="flex gap-2 pt-1">
            <Button
              size="sm"
              variant="primary"
              data-testid="llm-fix-apply"
              onClick={() => {
                onNote(applyFix(proposal) ? t('llm.fix.applied') : t('llm.fix.stale'))
                setProposal(null)
              }}
            >
              <Check className="size-3.5" /> {t('llm.fix.apply')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setProposal(null)}>
              <X className="size-3.5" /> {t('llm.fix.discard')}
            </Button>
          </div>
        </div>
      )}
    </section>
  )
}
