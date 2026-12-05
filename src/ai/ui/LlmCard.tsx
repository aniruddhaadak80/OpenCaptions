import { useEffect } from 'react'
import { Cpu, Download, HardDrive, Loader2, ShieldCheck, Trash2, X, Zap } from 'lucide-react'
import { useT, type MessageKey } from '../../i18n'
import { Button, Segmented, Toggle } from '../../components/ui'
import { cancelDownload, deleteModel, downloadModel, refreshLlm, setLlmChoice, setLlmEnabled, unloadModel, useLlm } from '../llm/engine'
import { LLM_TIERS, tierBlock, type TierChoice } from '../llm/tiers'
import type { Source } from '../llm/tasks'
import { cx } from '../../lib/cx'

const MB = 1_000_000

/** Opt-in switch, model choice, download / delete and status for the on-device LLM. */
export function LlmCard({ onNote }: { onNote: (s: string) => void }) {
  const t = useT()
  const enabled = useLlm((s) => s.enabled)
  const choice = useLlm((s) => s.choice)
  const cap = useLlm((s) => s.cap)
  const plan = useLlm((s) => s.plan)
  const status = useLlm((s) => s.status)
  const progress = useLlm((s) => s.progress)
  const error = useLlm((s) => s.error)

  useEffect(() => {
    if (enabled) void refreshLlm()
  }, [enabled])

  const largeBlock = cap ? tierBlock('large', cap) : null
  const options: { value: TierChoice; label: string; title: string }[] = [
    { value: 'auto', label: t('llm.choice.auto'), title: t('llm.choice.auto.title') },
    { value: 'small', label: t('llm.choice.small'), title: t('llm.choice.small.title') },
  ]
  if (cap && !largeBlock) options.push({ value: 'large', label: t('llm.choice.large'), title: t('llm.choice.large.title') })
  const shownChoice: TierChoice = choice === 'large' && largeBlock ? 'auto' : choice

  let pctLabel = ''
  if (progress?.stage === 'download') {
    const [done, total] = (progress.detail ?? '').split('/').map(Number)
    pctLabel =
      total > 0
        ? t('llm.downloadingBytes', { done: Math.round(done / MB), total: Math.round(total / MB) })
        : t('llm.downloading', { pct: `${Math.round(progress.progress * 100)}%` })
  } else if (status === 'downloading') pctLabel = t('llm.loading')

  return (
    <div className="mt-3 space-y-3 border-t border-line pt-3" data-testid="llm-card">
      <Toggle label={t('llm.toggle')} hint={t('llm.toggle.hint')} checked={enabled} onChange={setLlmEnabled} />
      {enabled && (
        <div className="space-y-3">
          {cap && (
            <Segmented
              label={t('llm.model')}
              value={shownChoice}
              onChange={(v) => setLlmChoice(v)}
              options={options.map((o) => ({ ...o, label: o.label }))}
            />
          )}
          {plan && (
            <p className="flex items-center gap-1.5 text-xs text-muted" data-testid="llm-plan">
              {plan.device === 'webgpu' ? <Zap className="size-3.5 shrink-0 text-sun" /> : <Cpu className="size-3.5 shrink-0" />}
              {t('llm.plan', { model: LLM_TIERS[plan.tier].label, backend: t(plan.device === 'webgpu' ? 'llm.backend.webgpu' : 'llm.backend.wasm'), mb: plan.sizeMB })}
            </p>
          )}
          {cap && largeBlock && choice !== 'small' && (
            <p className="text-xs text-muted" data-testid="llm-block">
              {t(`llm.block.${largeBlock}` as MessageKey)}
            </p>
          )}
          {cap && !cap.webgpu && <p className="text-xs text-muted">{t('llm.noGpu')}</p>}

          {status === 'downloading' ? (
            <div className="space-y-2" role="status" data-testid="llm-downloading">
              <div className="flex items-center gap-2 text-xs">
                <Loader2 className="size-3.5 animate-spin text-sun" />
                <span className="flex-1">{pctLabel}</span>
                <Button size="sm" variant="ghost" onClick={cancelDownload} data-testid="llm-cancel">
                  <X className="size-3.5" /> {t('llm.cancel')}
                </Button>
              </div>
              <div
                className="h-1.5 overflow-hidden rounded-full bg-line/60"
                role="progressbar"
                aria-label={t('llm.progress')}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round((progress?.progress ?? 0) * 100)}
              >
                <div className="h-full rounded-full bg-sun transition-[width]" style={{ width: `${Math.round((progress?.progress ?? 0) * 100)}%` }} />
              </div>
            </div>
          ) : status === 'absent' || status === 'error' ? (
            <div className="space-y-2">
              <p className="text-xs text-muted" data-testid="llm-status">
                {t('llm.status.absent')}
              </p>
              {plan && (
                <Button size="sm" variant="primary" onClick={() => void downloadModel()} data-testid="llm-download">
                  <Download className="size-3.5" /> {t('llm.download', { mb: plan.sizeMB })}
                </Button>
              )}
            </div>
          ) : status === 'cached' || status === 'ready' ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex items-center gap-1.5 text-xs" data-testid="llm-status">
                <HardDrive className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                {t(status === 'ready' ? 'llm.status.ready' : 'llm.status.cached')}
              </span>
              {status === 'ready' && (
                <Button size="sm" variant="ghost" onClick={unloadModel}>
                  {t('llm.unload')}
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                data-testid="llm-delete"
                onClick={async () => {
                  await deleteModel()
                  onNote(t('llm.deleted'))
                }}
              >
                <Trash2 className="size-3.5" /> {t('llm.delete')}
              </Button>
            </div>
          ) : null}

          {error && (
            <p className="rounded-lg bg-cut/10 px-3 py-2 text-xs text-cut" role="alert" data-testid="llm-error">
              {t('llm.error', { msg: error.slice(0, 160) })}
            </p>
          )}
          <p className="flex items-start gap-1.5 text-[11px] text-muted">
            <ShieldCheck className="mt-px size-3.5 shrink-0" />
            <span>
              {t('llm.privacy')} {plan && t('llm.license', { model: LLM_TIERS[plan.tier].label })}
            </span>
          </p>
        </div>
      )}
    </div>
  )
}

/** Small "AI" / "Rules" tag next to a generated result. */
export function SourceBadge({ source }: { source: Source }) {
  const t = useT()
  return (
    <span
      className={cx(
        'inline-flex shrink-0 items-center rounded-full px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide',
        source === 'llm' ? 'bg-sun/20 text-fg' : 'bg-raised text-muted border border-line',
      )}
      title={t(source === 'llm' ? 'llm.source.llm.title' : 'llm.source.rules.title')}
      data-testid="llm-source"
      data-source={source}
    >
      {t(source === 'llm' ? 'llm.source.llm' : 'llm.source.rules')}
    </span>
  )
}
