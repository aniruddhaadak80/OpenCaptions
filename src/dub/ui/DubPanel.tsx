import { useEffect, useMemo, useRef, useState } from 'react'
import { AudioLines, Languages, Loader2, Mic2, RefreshCw, ShieldAlert, Trash2, X } from 'lucide-react'
import { useT, type MessageKey } from '../../i18n'
import { useProject } from '../../state/store'
import { Button, SectionLabel, Segmented, Slider, Toggle } from '../../components/ui'
import { TRANSLATION_TARGETS } from '../../ai/translate'
import { formatTime } from '../../lib/media'
import { seek } from '../../app/player'
import { setAudioStatus, useAudioStatus } from '../../audio/status'
import type { EngineProgress } from '../../engine/types'
import { generateDub, removeDub, revoiceLine, setDub, setDubLine, type DubProgress } from '../actions'
import { dubActive, dubOf, type DubCaptions, type DubEngine } from '../settings'
import { translationRoute } from '../translate'
import { DUB_LANGS, defaultVoice, enginesFor, KOKORO, kokoroVoices, mmsModel } from '../voices'
import { speechSupported, systemVoices } from '../system-voice'

const NC_KEY = 'oc:dub-mms-nc'
const langLabel = (code: string) => TRANSLATION_TARGETS.find((l) => l.code === code)?.label ?? code

function readNcConsent(): boolean {
  try {
    return localStorage.getItem(NC_KEY) === '1'
  } catch {
    return false
  }
}

type Job = { stage: 'translate' | 'download' | 'speak'; progress: EngineProgress | null; abort: AbortController }

/** Dub panel: translated AI voice-over, made on this device, always labelled "AI dubbed". */
export function DubPanel() {
  const t = useT()
  const hasWords = useProject((p) => p.words.length > 0)
  const language = useProject((p) => p.language ?? 'en')
  const raw = useProject((p) => p.dub)
  const d = useMemo(() => dubOf({ dub: raw }), [raw])
  const has = d.segments.length > 0
  const bypass = useAudioStatus((s) => s.bypass)

  const [target, setTarget] = useState<string>(() => (raw ? d.target : language === 'hi' ? 'en' : 'hi'))
  const engines = enginesFor(target)
  const [pickedEngine, setEngine] = useState<DubEngine>(() => (raw && enginesFor(d.target).includes(d.engine) ? d.engine : engines[0]))
  const [pickedVoice, setVoice] = useState<string>(() => (raw ? d.voice : defaultVoice(engines[0], target)))
  // Keep engine/voice valid for the chosen language.
  const engine = engines.includes(pickedEngine) ? pickedEngine : engines[0]
  const voice =
    engine === 'kokoro' ? (kokoroVoices(target).some((v) => v.id === pickedVoice) ? pickedVoice : defaultVoice('kokoro', target)) : engine === 'mms' ? defaultVoice('mms', target) : pickedVoice
  const [captions, setCaptions] = useState<DubCaptions>(raw ? d.captions : 'translated')
  const [ncOk, setNcOk] = useState(readNcConsent)
  const [job, setJob] = useState<Job | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [checked, setChecked] = useState<{ key: string; route: Awaited<ReturnType<typeof translationRoute>> } | null>(null)
  const [, setVoicesTick] = useState(0)
  const busyLine = useRef<string | null>(null)
  const [lineBusy, setLineBusy] = useState<string | null>(null)

  // Which translator will run (Chrome built-in or a model download).
  const sourceLang = has && language === d.target && d.captions === 'translated' ? d.sourceLang : language
  const routeKey = `${sourceLang}>${target}`
  useEffect(() => {
    if (sourceLang === target) return
    let live = true
    void translationRoute(sourceLang, target).then((r) => live && setChecked({ key: `${sourceLang}>${target}`, route: r }))
    return () => {
      live = false
    }
  }, [sourceLang, target])
  const route = sourceLang === target ? ('same' as const) : checked?.key === routeKey ? checked.route : undefined

  // System voices load asynchronously.
  useEffect(() => {
    if (!speechSupported()) return
    const on = () => setVoicesTick((n) => n + 1)
    window.speechSynthesis.addEventListener?.('voiceschanged', on)
    return () => window.speechSynthesis.removeEventListener?.('voiceschanged', on)
  }, [])

  const mms = mmsModel(target)
  const needsConsent = engine === 'mms' && !ncOk
  const canRun = hasWords && !job && !needsConsent && !!route

  const onProgress: DubProgress = (stage, progress) => setJob((j) => (j ? { ...j, stage, progress } : j))

  const run = async () => {
    const abort = new AbortController()
    setError(null)
    setNote(null)
    setJob({ stage: 'translate', progress: null, abort })
    try {
      const r = await generateDub({ target, engine, voice, captions }, onProgress, abort.signal)
      setNote(t('dub.done', { count: r.lines, lang: langLabel(target) }))
      setAudioStatus({ bypass: false })
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError((e as Error).message)
    } finally {
      setJob(null)
    }
  }

  const revoice = async (id: string) => {
    if (busyLine.current) return
    busyLine.current = id
    setLineBusy(id)
    setError(null)
    try {
      await revoiceLine(id)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      busyLine.current = null
      setLineBusy(null)
    }
  }

  const stageText = (j: Job) => {
    const pct = Math.round((j.progress?.progress ?? 0) * 100)
    return j.stage === 'download' ? t('dub.stage.download', { pct }) : j.stage === 'speak' ? t('dub.stage.speak', { pct }) : t('dub.stage.translate', { pct })
  }

  const sysVoices = engine === 'system' ? systemVoices(target) : []

  return (
    <div className="space-y-6" data-testid="dub-panel">
      <div className="space-y-2">
        <p className="text-xs text-muted">{t('dub.intro')}</p>
        <p className="flex items-start gap-2 rounded-lg border border-line bg-raised px-3 py-2 text-[11px] text-fg" data-testid="dub-disclosure">
          <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-sun" aria-hidden /> {t('dub.disclosure')}
        </p>
      </div>

      {!hasWords && <p className="text-xs text-muted" data-testid="dub-need-words">{t('dub.needWords')}</p>}

      <section className="space-y-3 rounded-xl border border-line p-3" aria-labelledby="dub-make">
        <div id="dub-make" className="flex items-center gap-2 text-xs font-semibold">
          <Languages className="size-3.5 text-sun" aria-hidden /> {t('dub.make')}
        </div>
        <label className="block space-y-1.5 text-[13px]">
          <span className="text-muted">{t('dub.target')}</span>
          <select
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            className="w-full rounded-lg border border-line bg-raised px-2 py-1.5 text-sm"
            data-testid="dub-target"
          >
            {DUB_LANGS.map((code) => (
              <option key={code} value={code}>
                {langLabel(code)}
              </option>
            ))}
          </select>
        </label>
        <p className="text-[11px] text-muted" data-testid="dub-route">
          {route === 'same'
            ? t('dub.route.same')
            : route?.kind === 'chrome'
              ? t('dub.route.chrome')
              : route?.kind === 'model'
                ? t('dub.route.model', { mb: route.sizeMB })
                : route === null
                  ? t('dub.route.none', { from: langLabel(sourceLang), to: langLabel(target) })
                  : t('dub.route.checking')}
        </p>

        <SectionLabel>{t('dub.engine')}</SectionLabel>
        <div role="radiogroup" aria-label={t('dub.engine')} className="space-y-1.5">
          {engines.map((en) => (
            <button
              key={en}
              type="button"
              role="radio"
              aria-checked={engine === en}
              data-testid={`dub-engine-${en}`}
              onClick={() => {
                setEngine(en)
                setVoice(defaultVoice(en, target))
              }}
              className={`w-full rounded-lg border px-2.5 py-2 text-left text-xs transition-colors ${engine === en ? 'border-sun bg-sun/10 text-fg' : 'border-line text-muted hover:text-fg'}`}
            >
              <span className="block font-semibold">{t(`dub.engine.${en}` as MessageKey)}</span>
              <span className="text-[11px]">
                {en === 'kokoro'
                  ? t('dub.engine.kokoro.d', { mb: KOKORO.sizeMB })
                  : en === 'mms'
                    ? t('dub.engine.mms.d', { mb: mms?.sizeMB ?? 0 })
                    : t('dub.engine.system.d')}
              </span>
            </button>
          ))}
        </div>

        {engine === 'mms' && (
          <div className="space-y-2 rounded-lg border border-cut/40 bg-cut/5 p-2.5 text-[11px]" data-testid="dub-nc-notice">
            <p className="text-fg">{t('dub.nc.notice')}</p>
            <label className="flex items-start gap-2 text-fg">
              <input
                type="checkbox"
                checked={ncOk}
                data-testid="dub-nc-accept"
                className="mt-0.5"
                onChange={(e) => {
                  setNcOk(e.target.checked)
                  try {
                    localStorage.setItem(NC_KEY, e.target.checked ? '1' : '0')
                  } catch {
                    /* private mode */
                  }
                }}
              />
              <span>{t('dub.nc.accept')}</span>
            </label>
          </div>
        )}
        {engine === 'system' && <p className="text-[11px] text-muted" data-testid="dub-system-note">{speechSupported() ? t('dub.system.note') : t('dub.system.unsupported')}</p>}

        {engine === 'kokoro' && (
          <label className="block space-y-1.5 text-[13px]">
            <span className="text-muted">{t('dub.voice')}</span>
            <select value={voice} onChange={(e) => setVoice(e.target.value)} className="w-full rounded-lg border border-line bg-raised px-2 py-1.5 text-sm" data-testid="dub-voice">
              {kokoroVoices(target).map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} · {t(v.gender === 'm' ? 'dub.voice.m' : 'dub.voice.f')}
                </option>
              ))}
            </select>
          </label>
        )}
        {engine === 'system' && sysVoices.length > 0 && (
          <label className="block space-y-1.5 text-[13px]">
            <span className="text-muted">{t('dub.voice')}</span>
            <select value={voice} onChange={(e) => setVoice(e.target.value)} className="w-full rounded-lg border border-line bg-raised px-2 py-1.5 text-sm" data-testid="dub-voice">
              <option value="">{t('dub.voice.auto')}</option>
              {sysVoices.map((v) => (
                <option key={v.voiceURI} value={v.voiceURI}>
                  {v.name}
                </option>
              ))}
            </select>
          </label>
        )}

        <Segmented<DubCaptions>
          label={t('dub.captions')}
          value={captions}
          onChange={setCaptions}
          options={[
            { value: 'translated', label: t('dub.captions.translated'), title: t('dub.captions.translated.d') },
            { value: 'bilingual', label: t('dub.captions.bilingual'), title: t('dub.captions.bilingual.d') },
            { value: 'original', label: t('dub.captions.original'), title: t('dub.captions.original.d') },
          ]}
        />
        <p className="text-[11px] text-muted">{t(`dub.captions.${captions}.d` as MessageKey)}</p>

        {job ? (
          <div className="space-y-2" aria-live="polite">
            <div className="flex items-center gap-2 text-xs text-fg" data-testid="dub-progress">
              <Loader2 className="size-3.5 animate-spin" aria-hidden /> {stageText(job)}
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-raised" role="progressbar" aria-label={stageText(job)} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((job.progress?.progress ?? 0) * 100)}>
              <div className="h-full bg-sun transition-[width]" style={{ width: `${Math.round((job.progress?.progress ?? 0) * 100)}%` }} />
            </div>
            <Button size="sm" variant="ghost" onClick={() => job.abort.abort()} data-testid="dub-cancel">
              <X className="size-3.5" /> {t('dub.cancel')}
            </Button>
          </div>
        ) : (
          <Button variant="primary" size="sm" disabled={!canRun} onClick={() => void run()} data-testid="dub-generate">
            <Mic2 className="size-3.5" /> {has ? t('dub.regenerate') : t('dub.generate')}
          </Button>
        )}
        {error && (
          <p className="rounded-lg bg-cut/10 px-3 py-2 text-xs text-cut" role="alert" data-testid="dub-error">
            {t('dub.error', { message: error })}
          </p>
        )}
        {note && (
          <p className="text-xs text-fg" role="status" data-testid="dub-note">
            {note}
          </p>
        )}
      </section>

      {has && (
        <section className="space-y-3 rounded-xl border border-line p-3" data-testid="dub-mix" aria-labelledby="dub-mix-title">
          <div id="dub-mix-title" className="flex items-center gap-2 text-xs font-semibold">
            <AudioLines className="size-3.5 text-sun" aria-hidden /> {t('dub.mix', { lang: langLabel(d.target) })}
          </div>
          <Toggle label={t('dub.enabled')} hint={d.engine === 'system' ? t('dub.system.note') : t('dub.enabled.hint')} checked={d.enabled} onChange={(v) => setDub({ enabled: v })} />
          {dubActive(d) && (
            <Segmented
              label={t('dub.ab')}
              value={bypass ? 'a' : 'b'}
              onChange={(v) => setAudioStatus({ bypass: v === 'a' })}
              options={[
                { value: 'b', label: t('dub.ab.dub') },
                { value: 'a', label: t('dub.ab.original') },
              ]}
            />
          )}
          <Slider
            label={t('dub.original')}
            value={d.originalDb}
            min={-60}
            max={0}
            step={1}
            onChange={(v) => setDub({ originalDb: v }, 'dub-orig')}
            format={(v) => (v <= -60 ? t('dub.muted') : `${v} dB`)}
          />
          <Slider label={t('dub.level')} value={d.dubDb} min={-12} max={6} step={1} onChange={(v) => setDub({ dubDb: v }, 'dub-level')} format={(v) => `${v > 0 ? '+' : ''}${v} dB`} />

          <SectionLabel>{t('dub.lines', { count: d.segments.length })}</SectionLabel>
          <ol className="oc-scroll max-h-72 space-y-2 overflow-y-auto pr-1" data-testid="dub-lines">
            {d.segments.map((s, i) => (
              <li key={s.id} className="space-y-1 rounded-lg border border-line p-2">
                <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
                  <button type="button" className="font-mono tabular-nums hover:text-fg" onClick={() => seek(s.start)} aria-label={t('dub.seek', { time: formatTime(s.start) })}>
                    {formatTime(s.start)}
                  </button>
                  {d.engine !== 'system' && (
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-raised hover:text-fg disabled:opacity-50"
                      disabled={!!lineBusy || !!job}
                      onClick={() => void revoice(s.id)}
                      data-testid={`dub-revoice-${i}`}
                    >
                      {lineBusy === s.id ? <Loader2 className="size-3 animate-spin" aria-hidden /> : <RefreshCw className="size-3" aria-hidden />} {t('dub.revoice')}
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-muted" lang={d.sourceLang}>
                  {s.src}
                </p>
                <textarea
                  value={s.text}
                  lang={d.target}
                  rows={2}
                  aria-label={t('dub.lineLabel', { n: i + 1 })}
                  onChange={(e) => setDubLine(s.id, e.target.value)}
                  className="w-full resize-y rounded-md border border-line bg-raised px-2 py-1 text-sm"
                  data-testid={`dub-line-${i}`}
                />
              </li>
            ))}
          </ol>
          <Button size="sm" variant="ghost" onClick={removeDub} data-testid="dub-remove">
            <Trash2 className="size-3.5" /> {t('dub.remove')}
          </Button>
        </section>
      )}

      <p className="flex items-start gap-2 text-[11px] text-muted">
        <AudioLines className="mt-0.5 size-3.5 shrink-0" aria-hidden /> {t('dub.privacy')}
      </p>
    </div>
  )
}
