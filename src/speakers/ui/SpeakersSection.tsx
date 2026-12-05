import { useMemo, useRef, useState } from 'react'
import { Camera, Clapperboard, Minus, Plus, ScanFace, Trash2, Users, X } from 'lucide-react'
import { useT } from '../../i18n'
import { PRESETS } from '../../captions/presets'
import { Button, SectionLabel, Segmented, Slider, Toggle } from '../../components/ui'
import { useProject } from '../../state/store'
import type { RunFn } from '../../ai/ui/types'
import {
  addSecondCamera,
  clearSpeakers,
  detectSpeakers,
  findSeats,
  nudgeCamOffset,
  removeSecondCamera,
  renameSpeakerAction,
  setMulticam,
  setSpeakerProfile,
  setSpeakers,
} from '../actions'
import { NEURAL_SIZE_MB_UI } from '../models'
import { speakerTurns } from '../shots'
import { speakerColor, speakerNames, speakersOf, type DiarizeEngine } from '../types'
import { useSpeakerPlan } from '../useSpeakerPlan'

const selectCls = 'h-8 min-w-0 rounded-lg border border-line bg-surface px-2 text-xs text-fg'

/** Speaker diarization, speaker-coloured captions and podcast auto-multicam (AI panel). */
export function SpeakersSection({ busy, run, onNote }: { busy: boolean; run: RunFn; onNote: (s: string) => void }) {
  const t = useT()
  const words = useProject((p) => p.words)
  const hasMedia = useProject((p) => !!p.media)
  const raw = useProject((p) => p.speakers)
  const s = speakersOf({ speakers: raw })
  const names = useMemo(() => speakerNames(words), [words])
  const talk = useMemo(() => {
    const m = new Map<string, number>()
    for (const turn of speakerTurns(words.filter((w) => !w.cut), 0.3)) m.set(turn.speaker, (m.get(turn.speaker) ?? 0) + turn.end - turn.start)
    const total = [...m.values()].reduce((a, b) => a + b, 0)
    return (n: string) => (total > 0 ? Math.round(((m.get(n) ?? 0) / total) * 100) : 0)
  }, [words])
  const [engine, setEngine] = useState<DiarizeEngine>('quick')
  const [count, setCount] = useState('0')
  const camInput = useRef<HTMLInputElement>(null)
  const plan = useSpeakerPlan()
  const mc = s.multicam
  const shots = plan.multicam?.shots.length ?? 0

  return (
    <section className="space-y-3" data-testid="speakers">
      <SectionLabel>{t('speakers.title')}</SectionLabel>
      <p className="text-xs text-muted">{t('speakers.intro')}</p>

      <div className="space-y-2 rounded-xl border border-line p-3">
        <div className="flex items-center gap-2 text-xs font-semibold">
          <Users className="size-3.5 text-sun" /> {t('speakers.detect.title')}
        </div>
        <Segmented
          label={t('speakers.engine')}
          value={engine}
          onChange={setEngine}
          options={[
            { value: 'quick', label: t('speakers.engine.quick') },
            { value: 'neural', label: t('speakers.engine.neural') },
          ]}
        />
        <p className="text-xs text-muted" data-testid="speakers-engine-hint">
          {engine === 'quick' ? t('speakers.engine.quickHint') : t('speakers.engine.neuralHint', { mb: NEURAL_SIZE_MB_UI })}
        </p>
        <Segmented
          label={t('speakers.count')}
          value={count}
          onChange={setCount}
          options={[
            { value: '0', label: t('speakers.count.auto') },
            { value: '2', label: '2' },
            { value: '3', label: '3' },
            { value: '4', label: '4' },
          ]}
        />
        <Button
          size="sm"
          variant="primary"
          disabled={!hasMedia || !words.length || busy}
          data-testid="speakers-detect"
          onClick={async () => {
            const r = await run('speakers', (_l, signal, onProgress) =>
              detectSpeakers({ engine, numSpeakers: Number(count), signal, onProgress: (stage, p) => onProgress({ stage: stage === 'download' || stage === 'load' ? stage : 'speakers', progress: p }) }),
            )
            if (r) onNote(r.speakers > 0 ? t('speakers.done', { n: r.speakers }) : t('speakers.none'))
          }}
        >
          <Users className="size-3.5" /> {names.length ? t('speakers.detectAgain') : t('speakers.detect')}
        </Button>
        {!words.length && <p className="text-xs text-muted">{t('ai.needWords')}</p>}
      </div>

      {names.length > 0 && (
        <div className="space-y-2 rounded-xl border border-line p-3" data-testid="speakers-list">
          <ul className="space-y-2">
            {names.map((n) => (
              <SpeakerRow key={n} name={n} color={speakerColor(s, names, n)} share={talk(n)} styleId={s.profiles[n]?.styleId ?? ''} />
            ))}
          </ul>
          <Toggle label={t('speakers.colorCaptions')} hint={t('speakers.colorCaptions.hint')} checked={s.colorCaptions} onChange={(v) => setSpeakers({ colorCaptions: v })} />
          {s.colorCaptions && (
            <Segmented
              label={t('speakers.colorTarget')}
              value={s.colorTarget}
              onChange={(v) => setSpeakers({ colorTarget: v })}
              options={[
                { value: 'text', label: t('speakers.colorTarget.text') },
                { value: 'active', label: t('speakers.colorTarget.active') },
              ]}
            />
          )}
          <Button size="sm" variant="ghost" data-testid="speakers-clear" onClick={() => clearSpeakers()}>
            <Trash2 className="size-3.5" /> {t('speakers.clear')}
          </Button>
        </div>
      )}

      <div className="space-y-2 rounded-xl border border-line p-3" data-testid="speakers-multicam">
        <div className="flex items-center gap-2 text-xs font-semibold">
          <Clapperboard className="size-3.5 text-sun" /> {t('speakers.multicam.title')}
        </div>
        <p className="text-xs text-muted">{t('speakers.multicam.hint')}</p>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            disabled={!hasMedia || busy}
            data-testid="multicam-faces"
            onClick={async () => {
              const r = await run('track', (_l, signal, onProgress) => findSeats((p) => onProgress({ stage: 'track', progress: p }), signal))
              if (r) onNote(r.seats > 0 ? t('speakers.multicam.facesDone', { n: r.seats }) : t('speakers.multicam.noFaces'))
            }}
          >
            <ScanFace className="size-3.5" /> {t('speakers.multicam.findFaces')}
          </Button>
          <Button size="sm" disabled={!hasMedia || busy} data-testid="multicam-cam-add" onClick={() => camInput.current?.click()}>
            <Camera className="size-3.5" /> {mc.camB ? t('speakers.cam.replace') : t('speakers.cam.add')}
          </Button>
          <input
            ref={camInput}
            type="file"
            accept="video/*"
            className="hidden"
            data-testid="multicam-cam-input"
            aria-label={t('speakers.cam.add')}
            onChange={async (e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (!f) return
              const r = await run('sync', (_l, signal, onProgress) => addSecondCamera(f, { signal, onProgress: (_stage, p) => onProgress({ stage: 'sync', progress: p }) }))
              if (r) onNote(t('speakers.cam.synced', { sec: r.offset.toFixed(3), pct: Math.round(r.confidence * 100) }))
            }}
          />
        </div>

        {mc.seats.length > 0 && (
          <p className="text-xs text-muted" data-testid="multicam-seats">
            {t('speakers.multicam.seats', { n: mc.seats.length })}
          </p>
        )}

        {mc.camB && (
          <div className="space-y-1 rounded-lg bg-raised p-2 text-xs" data-testid="multicam-cam">
            <div className="flex items-center gap-2">
              <Camera className="size-3.5 shrink-0 text-sun" />
              <span className="min-w-0 flex-1 truncate font-medium">{mc.camB.name}</span>
              <button type="button" aria-label={t('speakers.cam.remove')} title={t('speakers.cam.remove')} className="rounded p-1 text-muted hover:text-fg" onClick={() => removeSecondCamera()}>
                <X className="size-3.5" />
              </button>
            </div>
            <div className="flex items-center gap-1 text-muted">
              <span className="flex-1" data-testid="multicam-offset">
                {t('speakers.cam.offset', { sec: mc.camB.offset.toFixed(3) })}
              </span>
              <button type="button" aria-label={t('speakers.cam.earlier')} title={t('speakers.cam.earlier')} className="rounded p-1 hover:bg-surface hover:text-fg" onClick={() => nudgeCamOffset(-0.01)}>
                <Minus className="size-3" />
              </button>
              <button type="button" aria-label={t('speakers.cam.later')} title={t('speakers.cam.later')} className="rounded p-1 hover:bg-surface hover:text-fg" onClick={() => nudgeCamOffset(0.01)}>
                <Plus className="size-3" />
              </button>
            </div>
            {mc.camB.confidence < 0.2 && <p className="text-cut">{t('speakers.cam.lowConfidence')}</p>}
          </div>
        )}

        {(mc.seats.length > 0 || mc.camB) && (
          <>
            <div data-testid="multicam-enable">
              <Toggle
                label={t('speakers.multicam.enable')}
                hint={names.length ? t('speakers.multicam.shots', { n: shots }) : t('speakers.multicam.needSpeakers')}
                checked={mc.enabled}
                onChange={(v) => setMulticam({ enabled: v })}
              />
            </div>
            {mc.enabled && (
              <>
                <Slider label={t('speakers.multicam.minShot')} value={mc.minShot} min={0.8} max={6} step={0.1} onChange={(v) => setMulticam({ minShot: v }, 'mc-min')} format={(v) => t('speakers.seconds', { n: v.toFixed(1) })} />
                <Segmented
                  label={t('speakers.multicam.transition')}
                  value={mc.transition}
                  onChange={(v) => setMulticam({ transition: v })}
                  options={[
                    { value: 'cut', label: t('speakers.multicam.cut') },
                    { value: 'smooth', label: t('speakers.multicam.smooth') },
                  ]}
                />
                {mc.seats.length > 0 && (
                  <Slider label={t('speakers.multicam.zoom')} value={mc.zoom} min={1} max={2} step={0.05} onChange={(v) => setMulticam({ zoom: v }, 'mc-zoom')} format={(v) => `${Math.round(v * 100)}%`} />
                )}
                {names.length > 0 && (
                  <ul className="space-y-1.5" data-testid="multicam-assign">
                    {names.map((n, i) => (
                      <li key={n} className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="size-2.5 shrink-0 rounded-full" style={{ background: speakerColor(s, names, n) }} aria-hidden />
                        <span className="min-w-0 flex-1 truncate font-medium">{n}</span>
                        {mc.camB && (
                          <select
                            aria-label={t('speakers.camFor', { name: n })}
                            className={selectCls}
                            value={String(s.profiles[n]?.cam ?? (i === 1 ? 1 : 0))}
                            onChange={(e) => setSpeakerProfile(n, { cam: e.target.value === '1' ? 1 : 0 })}
                          >
                            <option value="0">{t('speakers.cam.main')}</option>
                            <option value="1">{t('speakers.cam.second')}</option>
                          </select>
                        )}
                        {mc.seats.length > 0 && (
                          <select
                            aria-label={t('speakers.seatFor', { name: n })}
                            className={selectCls}
                            value={String(s.profiles[n]?.seat === undefined ? (i < mc.seats.length ? i : -1) : (s.profiles[n]?.seat ?? -1))}
                            onChange={(e) => setSpeakerProfile(n, { seat: Number(e.target.value) < 0 ? null : Number(e.target.value) })}
                          >
                            <option value="-1">{t('speakers.seat.wide')}</option>
                            {mc.seats.map((_, k) => (
                              <option key={k} value={k}>
                                {t('speakers.seat.n', { n: k + 1 })}
                              </option>
                            ))}
                          </select>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </>
        )}
      </div>
    </section>
  )
}

function SpeakerRow({ name, color, share, styleId }: { name: string; color: string; share: number; styleId: string }) {
  const t = useT()
  const [draft, setDraft] = useState(name)
  const [editing, setEditing] = useState(false)
  const cancel = useRef(false)
  const value = editing ? draft : name
  return (
    <li className="space-y-1.5 rounded-lg bg-raised p-2" data-testid="speaker-row">
      <div className="flex items-center gap-2">
        <label className="relative size-6 shrink-0 cursor-pointer overflow-hidden rounded-full ring-1 ring-line" style={{ background: color }} title={t('speakers.color', { name })}>
          <input
            type="color"
            value={color}
            aria-label={t('speakers.color', { name })}
            className="absolute inset-0 cursor-pointer opacity-0"
            onChange={(e) => setSpeakerProfile(name, { color: e.target.value }, `spk-color:${name}`)}
            data-testid="speaker-color"
          />
        </label>
        <input
          value={value}
          aria-label={t('speakers.rename', { name })}
          data-testid="speaker-name"
          className="h-8 min-w-0 flex-1 rounded-lg border border-line bg-surface px-2 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-sun"
          onFocus={() => {
            cancel.current = false
            setDraft(name)
            setEditing(true)
          }}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            setEditing(false)
            if (!cancel.current && draft.trim() && draft.trim() !== name) renameSpeakerAction(name, draft)
          }}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape') {
              cancel.current = true
              e.currentTarget.blur()
            }
          }}
        />
        <span className="shrink-0 font-mono text-xs tabular-nums text-muted" title={t('speakers.share', { pct: share })}>
          {share}%
        </span>
      </div>
      <select aria-label={t('speakers.style', { name })} className={`${selectCls} w-full`} value={styleId} onChange={(e) => setSpeakerProfile(name, { styleId: e.target.value || null })} data-testid="speaker-style">
        <option value="">{t('speakers.style.same')}</option>
        {PRESETS.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </li>
  )
}
