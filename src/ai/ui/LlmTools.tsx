import { useState } from 'react'
import { Check, SpellCheck2, X } from 'lucide-react'
import { useT } from '../../i18n'
import { Button, SectionLabel } from '../../components/ui'
import { useProject } from '../../state/store'
import { applyFix, captionTarget, proposeFix, type FixProposal } from '../llm/actions'
import { SourceBadge } from './LlmCard'
import type { RunFn } from './types'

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
