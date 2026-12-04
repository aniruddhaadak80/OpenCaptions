import { Activity, Sparkles } from 'lucide-react'
import { useT } from '../../i18n'
import { updateProject, useProject } from '../../state/store'
import { Button, Segmented, Slider, Toggle } from '../../components/ui'
import { setAudio } from '../../audio/actions'
import { audioOf } from '../../audio/settings'
import { setBeat } from '../actions'
import { beatOf, gridFor, musicKeyOf, type BeatDivision, type TempoScale } from '../settings'
import { useBeatStatus } from '../status'

export const BEAT_STYLE_ID = 'beat-sync'

/** Audio panel → Beat sync: snap caption pops, zoom punches and B-roll cuts to the music. */
export function BeatSyncSection() {
  const t = useT()
  const raw = useProject((p) => p.beat)
  const key = useProject((p) => musicKeyOf(p.id, audioOf(p)))
  const styleId = useProject((p) => p.styleId)
  const status = useBeatStatus()
  const b = beatOf({ beat: raw })
  const grid = gridFor(b, key)
  const bpm = grid ? Math.round((grid.bpm * b.tempo) * 10) / 10 : null
  const state = !b.enabled ? 'off' : !key ? 'none' : grid ? 'ready' : status === 'error' ? 'error' : 'working'

  return (
    <section className="space-y-2 rounded-xl border border-line p-3" data-testid="beat-sync" aria-labelledby="beat-sync-title">
      <div className="flex items-center gap-2 text-xs font-semibold" id="beat-sync-title">
        <Activity className="size-3.5 text-sun" aria-hidden /> {t('beat.title')}
      </div>
      <Toggle label={t('beat.enable')} hint={t('beat.hint')} checked={b.enabled} onChange={(v) => setBeat({ enabled: v })} />
      {b.enabled && (
        <>
          <p className="text-[11px] text-muted" aria-live="polite" data-testid="beat-status" data-state={state} data-bpm={bpm ?? ''}>
            {state === 'none'
              ? t('beat.needMusic')
              : state === 'ready' && bpm != null
                ? t('beat.ready', { bpm: String(bpm) })
                : state === 'error'
                  ? t('beat.error')
                  : t('beat.working')}
          </p>
          {state === 'none' && (
            <Button size="sm" data-testid="beat-add-music" onClick={() => setAudio({ music: { enabled: true } })}>
              {t('beat.addMusic')}
            </Button>
          )}
          <Segmented<string>
            label={t('beat.tempo')}
            value={String(b.tempo)}
            onChange={(v) => setBeat({ tempo: Number(v) as TempoScale })}
            options={[
              { value: '0.5', label: '½×', title: t('beat.tempo.half') },
              { value: '1', label: '1×', title: t('beat.tempo.detected') },
              { value: '2', label: '2×', title: t('beat.tempo.double') },
            ]}
          />
          <Segmented<string>
            label={t('beat.grid')}
            value={String(b.division)}
            onChange={(v) => setBeat({ division: Number(v) as BeatDivision })}
            options={[
              { value: '1', label: t('beat.grid.1') },
              { value: '2', label: t('beat.grid.2') },
              { value: '4', label: t('beat.grid.4') },
            ]}
          />
          <Slider label={t('beat.strength')} value={b.strength} min={0} max={1} step={0.05} onChange={(v) => setBeat({ strength: v }, 'beat-strength')} format={(v) => `${Math.round(v * 100)}%`} />
          <Slider
            label={t('beat.nudge')}
            value={b.offsetMs}
            min={-250}
            max={250}
            step={5}
            onChange={(v) => setBeat({ offsetMs: v }, 'beat-nudge')}
            format={(v) => `${v > 0 ? '+' : ''}${v} ms`}
          />
          <p className="text-[11px] text-muted">{t('beat.nudge.hint')}</p>
          <Toggle label={t('beat.captions')} hint={t('beat.captions.hint')} checked={b.captions} onChange={(v) => setBeat({ captions: v })} />
          <Toggle label={t('beat.zooms')} hint={t('beat.zooms.hint')} checked={b.zooms} onChange={(v) => setBeat({ zooms: v })} />
          <Toggle label={t('beat.broll')} hint={t('beat.broll.hint')} checked={b.broll} onChange={(v) => setBeat({ broll: v })} />
          {styleId !== BEAT_STYLE_ID && (
            <Button size="sm" data-testid="beat-style" onClick={() => updateProject((p) => ({ ...p, styleId: BEAT_STYLE_ID }))}>
              <Sparkles className="size-3.5" aria-hidden /> {t('beat.useStyle')}
            </Button>
          )}
        </>
      )}
    </section>
  )
}
