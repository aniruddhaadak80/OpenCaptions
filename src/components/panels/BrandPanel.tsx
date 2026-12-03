import { useEffect, useState } from 'react'
import { Check, RotateCcw, Save } from 'lucide-react'
import { FONT_CHOICES, getPreset } from '../../captions/presets'
import { DEFAULT_BRAND, type BrandKit, type SafeZoneId } from '../../captions/types'
import { saveBrandKit } from '../../state/brand'
import { useT } from '../../i18n'
import { updateProject, useProject } from '../../state/store'
import { Button, ColorField, SectionLabel, Segmented, Slider, Toggle } from '../ui'

export function BrandPanel() {
  const t = useT()
  const brand = useProject((p) => p.brand)
  const style = getPreset(useProject((p) => p.styleId))
  const [savedKit, setSavedKit] = useState(false)
  useEffect(() => {
    if (!savedKit) return
    const id = setTimeout(() => setSavedKit(false), 2000)
    return () => clearTimeout(id)
  }, [savedKit])
  const set = (patch: Partial<BrandKit>, key?: string) => updateProject((p) => ({ ...p, brand: { ...p.brand, ...patch } }), { key })

  return (
    <div className="space-y-6">
      <section>
        <SectionLabel>{t('brand.font')}</SectionLabel>
        <select
          aria-label={t('brand.font')}
          value={brand.fontFamily ?? ''}
          onChange={(e) => set({ fontFamily: e.target.value || null })}
          className="w-full h-10 rounded-xl border border-line bg-raised px-3 text-sm"
          style={{ fontFamily: brand.fontFamily ? `"${brand.fontFamily}"` : undefined }}
        >
          <option value="">{t('brand.fontDefault')} ({style.font.family.replace(' Variable', '')})</option>
          {FONT_CHOICES.map((f) => (
            <option key={f} value={f} style={{ fontFamily: `"${f}"` }}>
              {f.replace(' Variable', '')}
            </option>
          ))}
        </select>
      </section>
      <section className="space-y-3">
        <SectionLabel>{t('brand.colours')}</SectionLabel>
        <ColorField label={t('brand.text')} value={brand.textColor} fallback={style.colors.text} onChange={(v) => set({ textColor: v })} />
        <ColorField label={t('brand.active')} value={brand.activeColor} fallback={style.colors.active} onChange={(v) => set({ activeColor: v })} />
        <ColorField label={t('brand.emphasis')} value={brand.emphasisColor} fallback={style.colors.emphasis} onChange={(v) => set({ emphasisColor: v })} />
      </section>
      <section className="space-y-4">
        <SectionLabel>{t('brand.layout')}</SectionLabel>
        <Slider label={t('brand.size')} value={brand.scale} min={0.5} max={1.8} onChange={(v) => set({ scale: v }, 'scale')} format={(v) => `${Math.round(v * 100)}%`} />
        <Slider label={t('brand.position')} value={brand.positionY} min={0.1} max={0.92} onChange={(v) => set({ positionY: v }, 'posY')} format={(v) => `${Math.round(v * 100)}%`} />
      </section>
      <section className="space-y-3">
        <SectionLabel>{t('brand.safe')}</SectionLabel>
        <Segmented<SafeZoneId>
          label={t('brand.safe')}
          value={brand.safeZone}
          onChange={(v) => set({ safeZone: v })}
          options={[
            { value: 'tiktok', label: 'TikTok' },
            { value: 'reels', label: 'Reels' },
            { value: 'shorts', label: 'Shorts' },
            { value: 'none', label: t('common.none') },
          ]}
        />
        <Toggle label={t('brand.safeShow')} checked={brand.showSafeZone} onChange={(v) => set({ showSafeZone: v })} />
      </section>
      <div className="flex gap-2">
        <Button
          size="sm"
          onClick={() => {
            saveBrandKit(brand)
            setSavedKit(true)
          }}
          data-testid="save-brand"
        >
          {savedKit ? <Check className="size-3.5" /> : <Save className="size-3.5" />} {savedKit ? t('brand.saved') : t('brand.saveKit')}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => set({ ...DEFAULT_BRAND })}>
          <RotateCcw className="size-3.5" /> {t('brand.reset')}
        </Button>
      </div>
    </div>
  )
}
