import { useT } from '../../i18n'
import { resolveOverlays, type Overlays, type ProgressBarOverlay, type TitleOverlay } from '../../captions/overlays'
import { updateProject, useProject } from '../../state/store'
import { ColorField, SectionLabel, Segmented, Slider, Toggle } from '../ui'
import { StickersSection } from '../../stickers/StickersSection'

const TITLE_DURATIONS = [0, 3, 5, 10]

function patchOverlays(fn: (o: Overlays) => Overlays, key?: string) {
  updateProject((p) => ({ ...p, overlays: fn(resolveOverlays(p.overlays)) }), { key })
}

export function OverlaysPanel() {
  const t = useT()
  const raw = useProject((p) => p.overlays)
  const o = resolveOverlays(raw)
  const setProgress = (patch: Partial<ProgressBarOverlay>, key?: string) => patchOverlays((x) => ({ ...x, progress: { ...x.progress, ...patch } }), key)
  const setTitle = (patch: Partial<TitleOverlay>, key?: string) => patchOverlays((x) => ({ ...x, title: { ...x.title, ...patch } }), key)

  return (
    <div className="space-y-6" data-testid="overlays-panel">
      <StickersSection />

      <section className="space-y-3">
        <SectionLabel>{t('overlay.title')}</SectionLabel>
        <Toggle label={t('overlay.titleShow')} checked={o.title.enabled} onChange={(v) => setTitle({ enabled: v })} />
        <input
          type="text"
          value={o.title.text}
          maxLength={80}
          aria-label={t('overlay.titleText')}
          placeholder={t('overlay.titlePlaceholder')}
          data-testid="title-text"
          onChange={(e) => setTitle({ text: e.target.value, enabled: o.title.enabled || e.target.value.length > 0 }, 'title-text')}
          className="h-10 w-full rounded-xl border border-line bg-raised px-3 text-sm outline-none focus:ring-2 focus:ring-sun/60"
        />
        <Segmented<TitleOverlay['look']>
          label={t('overlay.look')}
          value={o.title.look}
          onChange={(v) => setTitle({ look: v })}
          options={[
            { value: 'pill', label: t('overlay.look.pill') },
            { value: 'banner', label: t('overlay.look.banner') },
            { value: 'outline', label: t('overlay.look.outline') },
          ]}
        />
        <ColorField label={t('brand.text')} value={o.title.color} fallback="#111111" onChange={(v) => setTitle({ color: v ?? '#111111' })} />
        <ColorField label={t('overlay.titleBg')} value={o.title.background} fallback="#FACC15" onChange={(v) => setTitle({ background: v ?? '#FACC15' })} />
        <Slider label={t('overlay.titleY')} value={o.title.y} min={0.08} max={0.9} onChange={(v) => setTitle({ y: v }, 'title-y')} format={(v) => `${Math.round(v * 100)}%`} />
        <Segmented<string>
          label={t('overlay.titleFor')}
          value={String(o.title.duration)}
          onChange={(v) => setTitle({ duration: Number(v) })}
          options={TITLE_DURATIONS.map((d) => ({ value: String(d), label: d === 0 ? t('overlay.whole') : t('overlay.seconds', { n: d }) }))}
        />
      </section>

      <section className="space-y-3">
        <SectionLabel>{t('overlay.progress')}</SectionLabel>
        <Toggle label={t('overlay.progressShow')} checked={o.progress.enabled} onChange={(v) => setProgress({ enabled: v })} />
        <Segmented<ProgressBarOverlay['position']>
          label={t('overlay.progress')}
          value={o.progress.position}
          onChange={(v) => setProgress({ position: v })}
          options={[
            { value: 'top', label: t('overlay.top') },
            { value: 'bottom', label: t('overlay.bottom') },
          ]}
        />
        <ColorField label={t('overlay.colour')} value={o.progress.color} fallback="#FACC15" onChange={(v) => setProgress({ color: v ?? '#FACC15' })} />
        <Slider
          label={t('overlay.thickness')}
          value={o.progress.thickness}
          min={0.003}
          max={0.025}
          step={0.001}
          onChange={(v) => setProgress({ thickness: v }, 'pb-thick')}
          format={(v) => `${(v * 100).toFixed(1)}%`}
        />
      </section>
    </div>
  )
}
