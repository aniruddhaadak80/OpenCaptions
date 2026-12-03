import { useState } from 'react'
import { Check } from 'lucide-react'
import { useT } from '../../i18n'
import { PRESETS } from '../../captions/presets'
import { updateProject, useProject } from '../../state/store'
import { DemoCanvas } from '../DemoCanvas'
import { cx } from '../../lib/cx'

const THUMB_BRAND = { positionY: 0.4, scale: 1.35 }
const HUES = [260, 20, 200, 300, 160, 330, 280, 30, 120, 350, 50, 0, 90, 140]

export function StylePanel() {
  const t = useT()
  const styleId = useProject((p) => p.styleId)
  // Thumbnails sit still until hovered or focused: 14 animated canvases next to the live
  // preview cost a lot of main-thread time on phones and low-end laptops.
  const [live, setLive] = useState<string | null>(null)
  return (
    <div className="grid grid-cols-2 gap-3" role="radiogroup" aria-label={t('editor.captionStyle')}>
      {PRESETS.map((s, i) => {
        const active = s.id === styleId
        return (
          <button
            key={s.id}
            type="button"
            role="radio"
            aria-checked={active}
            data-testid={`style-${s.id}`}
            onClick={() => updateProject((p) => ({ ...p, styleId: s.id }))}
            onPointerEnter={() => setLive(s.id)}
            onPointerLeave={() => setLive((v) => (v === s.id ? null : v))}
            onFocus={() => setLive(s.id)}
            onBlur={() => setLive((v) => (v === s.id ? null : v))}
            className={cx(
              'group relative overflow-hidden rounded-2xl text-left transition-all',
              active ? 'ring-2 ring-sun shadow-[0_10px_30px_-10px_rgba(250,204,21,0.6)]' : 'ring-1 ring-line hover:ring-fg/30',
            )}
          >
            <DemoCanvas
              style={s}
              text="This changes everything"
              width={150}
              height={168}
              hue={HUES[i % HUES.length]}
              brand={THUMB_BRAND}
              className="block w-full h-auto"
              paused={live !== s.id}
              label={t('hero.stylePreview', { name: s.name })}
            />
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 to-transparent px-2.5 pb-2 pt-6">
              <div className="flex items-center gap-1 text-[13px] font-semibold text-white">
                {s.name}
                {active && <Check className="size-3.5 text-sun" />}
              </div>
              <div className="truncate text-[10px] text-white/60">{s.tagline}</div>
            </div>
          </button>
        )
      })}
    </div>
  )
}
