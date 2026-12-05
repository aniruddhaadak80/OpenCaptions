import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Check, ChevronRight, Copy, Download, Eraser, ExternalLink, Gauge, Loader2, Mic, Monitor, Play, Plus, Radio, Square, Waves } from 'lucide-react'
import { toast } from '../app/toast'
import { Footer } from '../components/landing/Footer'
import { SectionHeading } from '../components/landing/CompareTable'
import { Logo, Wordmark } from '../components/Logo'
import { TopControls } from '../components/TopControls'
import { Button, Segmented, Slider, Toggle } from '../components/ui'
import { DEFAULT_STYLE_ID, getPreset, PRESETS, STYLE_CATEGORIES } from '../captions/presets'
import { TRANSLATION_TARGETS } from '../ai/translate'
import { toSRT } from '../engine/exporters'
import { supportedLanguages } from '../engine/languages'
import { MODEL_SIZE_MB } from '../engine/models'
import type { ModelSize } from '../engine/types'
import { getLocale, useT, type MessageKey } from '../i18n'
import { canonicalOf, hrefOf, ROUTES, type SeoRoute } from '../seo/routes'
import { Broadcaster, channelTransport, RelaySocket, type RelayStatus, type Transport } from './broadcast'
import { captureSupported, NoAudioTrackError, type LiveSource } from './capture'
import { demoEngine, whisperEngine, type LiveEngineId } from './engine'
import { formatLatency } from './latency'
import { LiveCanvas } from './LiveCanvas'
import { DEFAULT_WS_PORT, overlayUrl, parsePort, parseRelayToken, type OverlayBackground, type OverlayShow } from './params'
import { DEFAULT_ROOM } from './protocol'
import { IDLE_STATE, LiveSession, type LiveState } from './session'
import { LiveTranslator } from './translate'

interface Settings {
  source: LiveSource
  engine: LiveEngineId
  model: ModelSize
  language: string
  translateTo: string
  styleId: string
  positionY: number
  scale: number
  relay: boolean
  port: number
  bg: OverlayBackground
  show: OverlayShow
}

const DEFAULTS: Settings = {
  source: 'mic',
  engine: 'whisper',
  model: 'base',
  language: '',
  translateTo: '',
  styleId: DEFAULT_STYLE_ID,
  positionY: 0.72,
  scale: 1,
  relay: false,
  port: DEFAULT_WS_PORT,
  bg: 'transparent',
  show: 'both',
}

const STORE_KEY = 'oc:live'
const STYLE_IDS = new Set(PRESETS.map((p) => p.id))
const LANG_CODES = new Set(supportedLanguages.map((l) => l.code))
const TARGET_CODES = new Set(TRANSLATION_TARGETS.map((l) => l.code))

/** Saved settings, validated field by field, then the page's query parameters (?engine=demo, ?ws=7878). */
function loadSettings(): Settings {
  const s = { ...DEFAULTS }
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null') as Partial<Settings> | null
    if (raw && typeof raw === 'object') {
      if (raw.source === 'mic' || raw.source === 'tab' || raw.source === 'demo') s.source = raw.source
      if (raw.engine === 'whisper' || raw.engine === 'demo') s.engine = raw.engine
      if (raw.model === 'tiny' || raw.model === 'base') s.model = raw.model
      if (typeof raw.language === 'string' && (raw.language === '' || LANG_CODES.has(raw.language))) s.language = raw.language
      if (typeof raw.translateTo === 'string' && (raw.translateTo === '' || TARGET_CODES.has(raw.translateTo))) s.translateTo = raw.translateTo
      if (typeof raw.styleId === 'string' && STYLE_IDS.has(raw.styleId)) s.styleId = raw.styleId
      if (typeof raw.positionY === 'number' && raw.positionY >= 0.1 && raw.positionY <= 0.9) s.positionY = raw.positionY
      if (typeof raw.scale === 'number' && raw.scale >= 0.5 && raw.scale <= 2) s.scale = raw.scale
      if (typeof raw.relay === 'boolean') s.relay = raw.relay
      const port = parsePort(String(raw.port ?? ''))
      if (port) s.port = port
      if (raw.bg === 'transparent' || raw.bg === 'green') s.bg = raw.bg
      if (raw.show === 'both' || raw.show === 'original' || raw.show === 'translation') s.show = raw.show
    }
  } catch {
    /* ignore */
  }
  const q = new URLSearchParams(location.search)
  if (q.get('engine') === 'demo') s.engine = 'demo'
  if (q.get('engine') === 'whisper') s.engine = 'whisper'
  const ws = parsePort(q.get('ws'))
  if (ws) {
    s.relay = true
    s.port = ws
  }
  return s
}

const clock = () => performance.now() / 1000

/** Relay access token from the page URL (`opencaptions live --token` prints it); never stored. */
const urlRelayToken = (): string | null => (typeof location === 'undefined' ? null : parseRelayToken(new URLSearchParams(location.search).get('token')))

function errorKey(name: string): MessageKey | null {
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'live.error.permission'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'live.error.noDevice'
  if (name === new NoAudioTrackError().name) return 'live.error.noAudio'
  if (name === 'NotSupportedError') return 'live.error.unsupported'
  return null
}

function useSession(session: LiveSession | null): LiveState {
  const subscribe = useCallback((f: () => void) => session?.subscribe(f) ?? (() => undefined), [session])
  return useSyncExternalStore(
    subscribe,
    () => session?.snapshot ?? IDLE_STATE,
    () => IDLE_STATE,
  )
}

/** The live-captions page: studio, OBS setup, how it works and FAQ. Prerendered for search engines. */
export function LivePage({ route }: { route: SeoRoute }) {
  const t = useT()
  const base = import.meta.env.BASE_URL
  const home = hrefOf(ROUTES.find((r) => r.kind === 'home' && r.locale === route.locale) ?? ROUTES[0], base)
  const [settings, setSettings] = useState<Settings>(DEFAULTS)
  const [mounted, setMounted] = useState(false)
  const [session, setSession] = useState<LiveSession | null>(null)
  const state = useSession(session)
  const [relayStatus, setRelayStatus] = useState<RelayStatus>('off')
  const broadcaster = useRef<Broadcaster | null>(null)

  // Browser-only state after the first render (the build renders this page without a window).
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSettings(loadSettings())
    setMounted(true)
  }, [])
  useEffect(() => {
    if (!mounted) return
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(settings))
    } catch {
      /* ignore */
    }
  }, [settings, mounted])
  const set = useCallback(<K extends keyof Settings>(k: K, v: Settings[K]) => setSettings((s) => ({ ...s, [k]: v })), [])

  const style = useMemo(() => getPreset(settings.styleId), [settings.styleId])
  const running = state.status === 'listening' || state.status === 'loading'

  // Transports: always the BroadcastChannel; the relay socket while it is switched on.
  useEffect(() => {
    if (!mounted) return
    const transports: Transport[] = []
    const ch = channelTransport(DEFAULT_ROOM)
    if (ch) transports.push(ch)
    if (settings.relay) transports.push(new RelaySocket(settings.port, DEFAULT_ROOM, setRelayStatus, undefined, undefined, urlRelayToken()))
    const b = new Broadcaster(DEFAULT_ROOM, transports, clock)
    broadcaster.current = b
    return () => {
      b.clear()
      b.close()
      broadcaster.current = null
      setRelayStatus('off')
    }
  }, [mounted, settings.relay, settings.port])

  useEffect(() => {
    const publish = () => broadcaster.current?.publish(state, { styleId: settings.styleId, positionY: settings.positionY, scale: settings.scale })
    publish()
    const id = setInterval(publish, 1000)
    return () => clearInterval(id)
  }, [state, settings.styleId, settings.positionY, settings.scale, settings.relay, settings.port])

  useEffect(() => () => void session?.stop(), [session])

  const start = () => {
    void session?.stop()
    const engine =
      settings.engine === 'demo'
        ? demoEngine(t('live.demoScript'), { language: settings.language || 'en' })
        : whisperEngine(settings.model, 'webgpu')
    const s = new LiveSession({ engine, language: settings.language, translateTo: settings.translateTo, now: clock })
    setSession(s)
    void s.start(settings.source)
  }
  const stop = () => void session?.stop()

  const liveHref = mounted ? new URL(hrefOf(route, base), location.origin).href : canonicalOf(route)
  const obsUrl = overlayUrl(liveHref, { ws: settings.relay ? settings.port : null, token: mounted ? urlRelayToken() : null, bg: settings.bg, show: settings.show })
  const popout = () => {
    const url = overlayUrl(liveHref, { bg: settings.bg === 'transparent' ? 'black' : settings.bg, show: settings.show })
    window.open(url, 'oc-live-overlay', 'popup,width=960,height=540')
  }
  const copy = async (text: string, done: MessageKey) => {
    try {
      await navigator.clipboard.writeText(text)
      toast(t(done), { kind: 'success' })
    } catch {
      /* clipboard blocked: the text stays selectable on the page */
    }
  }
  const transcriptText = state.transcript.map((w) => w.text.trim()).join(state.language && /^(zh|ja|th|lo|my|km)$/.test(state.language) ? '' : ' ')
  const downloadSrt = () => {
    const srt = toSRT({ language: state.language || 'en', words: state.transcript, durationSec: state.transcript.at(-1)?.end ?? 0 })
    const url = URL.createObjectURL(new Blob([srt], { type: 'application/x-subrip' }))
    const a = document.createElement('a')
    a.href = url
    a.download = 'live-captions.srt'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const errKey = state.error ? errorKey(state.error.name) : null
  const errorText = state.error ? (errKey ? t(errKey) : t('live.error.generic', { message: state.error.message })) : null
  const pct = Math.round((state.progress?.progress ?? 0) * 100)
  const translationModel = settings.translateTo && settings.language ? LiveTranslator.modelFor(settings.language, settings.translateTo) : null
  const sourceOk = mounted ? captureSupported(settings.source) : true

  return (
    <div className="relative min-h-dvh overflow-x-clip" data-testid="live-page" data-route={route.id}>
      <a href="#main" className="sr-only z-[90] rounded-full bg-sun px-4 py-2 font-medium text-ink focus:not-sr-only focus:fixed focus:left-3 focus:top-3">
        {t('nav.skip')}
      </a>
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[900px] overflow-hidden" aria-hidden>
        <div className="absolute -left-40 -top-40 size-[640px] rounded-full bg-sun/20 blur-[140px] dark:bg-sun/10" />
        <div className="absolute -right-40 top-40 size-[560px] rounded-full bg-rose/20 blur-[140px] dark:bg-rose/15" />
        <div className="oc-grain" />
      </div>

      <header className="sticky top-0 z-40 border-b border-line bg-bg/90 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center gap-3 px-5 py-3.5">
          <a href={home} className="flex items-center gap-2.5" aria-label={`OpenCaptions, ${t('nav.home')}`}>
            <Logo size={32} />
            <Wordmark className="text-xl" />
          </a>
          <div className="ml-auto">
            <TopControls showShortcuts={false} />
          </div>
        </div>
      </header>

      <main id="main" tabIndex={-1} className="relative z-10 outline-none">
        <div className="mx-auto max-w-7xl px-5 pb-10 pt-8 lg:pt-12">
          <nav aria-label={t('seo.breadcrumb')} className="mb-6 text-sm text-muted">
            <ol className="flex flex-wrap items-center gap-1.5">
              <li>
                <a href={home} className="underline-offset-4 hover:text-fg hover:underline">
                  OpenCaptions
                </a>
              </li>
              <li aria-hidden>
                <ChevronRight className="size-3.5" />
              </li>
              <li>
                <span aria-current="page" className="text-fg">
                  {t('footer.live')}
                </span>
              </li>
            </ol>
          </nav>
          {/* Not font-mono (no Bengali / Devanagari glyphs), and letter-spacing only for Latin: it breaks conjuncts. */}
          <p className={`text-xs font-semibold uppercase text-muted ${getLocale() === 'en' ? 'tracking-[0.18em]' : ''}`}>{t('live.kicker')}</p>
          <h1 className="mt-4 max-w-4xl font-display text-[clamp(2.4rem,6vw,4.25rem)] font-extrabold leading-[0.98] tracking-[-0.04em]">{t('live.h1')}</h1>
          <p className="mt-5 max-w-3xl text-lg leading-relaxed text-muted">{t('live.lede')}</p>
        </div>

        <section className="mx-auto grid max-w-7xl gap-5 px-5 pb-16 lg:grid-cols-[minmax(0,1.6fr)_minmax(320px,1fr)]" aria-labelledby="live-studio-title">
          <h2 id="live-studio-title" className="sr-only">
            {t('live.studio')}
          </h2>
          <div className="min-w-0 space-y-4">
            <div className="relative overflow-hidden rounded-[var(--radius-card)] border border-line bg-[#0b0b12] shadow-[var(--shadow-card,0_10px_40px_-20px_rgba(0,0,0,.5))]">
              <LiveCanvas
                words={state.words}
                style={style}
                language={state.language}
                translation={settings.show === 'original' ? null : state.translation}
                positionY={settings.positionY}
                scale={settings.scale}
                width={1280}
                height={720}
                background="stage"
                now={clock}
                className="block aspect-video h-auto w-full"
                label={t('live.preview')}
              />
              <div className="absolute inset-x-3 top-3 flex flex-wrap items-center gap-2 text-xs font-medium text-white">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-black/60 px-2.5 py-1 backdrop-blur" data-testid="live-status" data-status={state.status}>
                  <span className={`size-2 rounded-full ${state.status === 'listening' ? 'animate-pulse bg-rose' : state.status === 'error' ? 'bg-cut' : 'bg-white/50'}`} aria-hidden />
                  {t(`live.status.${state.status}` as MessageKey)}
                </span>
                {state.status === 'listening' && (
                  <span
                    className="inline-flex items-center gap-1.5 rounded-full bg-black/60 px-2.5 py-1 backdrop-blur"
                    title={t('live.latency.hint')}
                    data-testid="live-latency"
                    data-level={state.latency ?? ''}
                  >
                    <Gauge className="size-3.5" aria-hidden />
                    {t('live.latency')} {formatLatency(state.latencyMs)}
                    {state.latency && (
                      <span className={state.latency === 'good' ? 'text-emerald-300' : state.latency === 'ok' ? 'text-amber-300' : 'text-red-300'}>
                        · {t(`live.latency.${state.latency}` as MessageKey)}
                      </span>
                    )}
                  </span>
                )}
                {state.device && state.status === 'listening' && (
                  <span className="rounded-full bg-black/60 px-2.5 py-1 backdrop-blur">{t('live.device', { device: state.device === 'none' ? 'demo' : state.device.toUpperCase() })}</span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {running ? (
                <Button variant="danger" size="lg" onClick={stop} data-testid="live-stop">
                  {state.status === 'loading' ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Square className="size-4 fill-current" aria-hidden />}
                  {state.status === 'loading' && state.progress ? t('live.loading', { pct }) : t('live.stop')}
                </Button>
              ) : (
                <Button variant="primary" size="lg" onClick={start} disabled={!sourceOk} data-testid="live-start">
                  <Play className="size-4 fill-current" aria-hidden /> {t('live.start')}
                </Button>
              )}
              <Button onClick={() => session?.clearScreen()} disabled={!state.words.length} data-testid="live-clear">
                <Eraser className="size-4" aria-hidden /> {t('live.clear')}
              </Button>
              <div className="ml-auto flex min-w-40 items-center gap-2 text-xs text-muted">
                <Waves className="size-4" aria-hidden />
                <span id="live-level-label">{t('live.level')}</span>
                <span
                  className="relative h-2 w-24 overflow-hidden rounded-full bg-raised"
                  role="meter"
                  aria-labelledby="live-level-label"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(state.level * 100)}
                  data-testid="live-level"
                >
                  <span className="absolute inset-y-0 left-0 rounded-full bg-sun transition-[width] duration-100" style={{ width: `${Math.round(state.level * 100)}%` }} />
                </span>
              </div>
            </div>
            <div aria-live="polite">
              {errorText && (
                <p role="alert" className="rounded-xl bg-cut/10 px-3 py-2 text-sm text-cut" data-testid="live-error">
                  {errorText}
                </p>
              )}
              {!sourceOk && (
                <p role="alert" className="rounded-xl bg-cut/10 px-3 py-2 text-sm text-cut">
                  {t('live.error.unsupported')}
                </p>
              )}
            </div>

            <div className="rounded-[var(--radius-card)] border border-line bg-surface p-5">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-semibold">{t('live.transcript')}</h3>
                <div className="ml-auto flex gap-2">
                  <Button size="sm" onClick={() => void copy(transcriptText, 'live.copied')} disabled={!transcriptText}>
                    <Copy className="size-3.5" aria-hidden /> {t('live.copy')}
                  </Button>
                  <Button size="sm" onClick={downloadSrt} disabled={!state.transcript.length} data-testid="live-srt">
                    <Download className="size-3.5" aria-hidden /> {t('live.downloadSrt')}
                  </Button>
                </div>
              </div>
              <p className="oc-scroll mt-3 max-h-40 overflow-y-auto whitespace-pre-wrap text-sm leading-relaxed" data-testid="live-transcript" aria-live="off">
                {transcriptText || (!state.words.length && <span className="text-muted">{t('live.transcript.empty')}</span>)}
                {state.words.some((w) => !w.final) && (
                  <span className="text-muted"> {state.words.filter((w) => !w.final).map((w) => w.text.trim()).join(' ')}</span>
                )}
              </p>
            </div>
          </div>

          <div className="min-w-0 space-y-4">
            <fieldset className="space-y-4 rounded-[var(--radius-card)] border border-line bg-surface p-5" disabled={running}>
              <legend className="sr-only">{t('live.studio')}</legend>
              <div className="space-y-2">
                <p className="text-[13px] text-muted">{t('live.source')}</p>
                <div role="radiogroup" aria-label={t('live.source')} className="grid grid-cols-3 gap-1 rounded-2xl border border-line bg-raised p-1">
                  {(
                    [
                      ['mic', Mic, t('live.source.mic')],
                      ['tab', Monitor, t('live.source.tab')],
                      ['demo', Waves, t('live.source.demo')],
                    ] as const
                  ).map(([value, Icon, label]) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={settings.source === value}
                      onClick={() => set('source', value)}
                      className={`flex min-h-9 flex-col items-center justify-center gap-1 rounded-xl px-2 py-1.5 text-center text-[13px] font-medium leading-tight transition-all sm:flex-row ${
                        settings.source === value ? 'bg-surface text-fg shadow-sm dark:bg-white/10' : 'text-muted hover:text-fg'
                      }`}
                    >
                      <Icon className="size-3.5 shrink-0" aria-hidden />
                      {label}
                    </button>
                  ))}
                </div>
                {settings.source === 'tab' && <p className="text-xs text-muted">{t('live.source.tabHint')}</p>}
              </div>
              <Field label={t('live.engine')} id="live-engine">
                <select id="live-engine" className={SELECT} value={settings.engine} onChange={(e) => set('engine', e.target.value as LiveEngineId)} data-testid="live-engine">
                  <option value="whisper">{t('live.engine.whisper')}</option>
                  <option value="demo">{t('live.engine.demo')}</option>
                </select>
                {settings.engine === 'demo' && <p className="text-xs text-muted">{t('live.engine.demoHint')}</p>}
              </Field>
              {settings.engine === 'whisper' && (
                <div className="space-y-2">
                  <p className="text-[13px] text-muted">{t('live.model')}</p>
                  <Segmented
                    className="flex-wrap"
                    label={t('live.model')}
                    value={settings.model}
                    onChange={(v) => set('model', v)}
                    options={[
                      { value: 'tiny', label: t('live.model.tiny') },
                      { value: 'base', label: t('live.model.base') },
                    ]}
                  />
                  <p className="text-xs text-muted">{t('live.download', { size: MODEL_SIZE_MB[settings.model].webgpu })}</p>
                </div>
              )}
              <Field label={t('live.language')} id="live-language">
                <select id="live-language" className={SELECT} value={settings.language} onChange={(e) => set('language', e.target.value)} data-testid="live-language">
                  <option value="">{t('live.language.auto')}</option>
                  {supportedLanguages.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t('live.translate')} id="live-translate">
                <select id="live-translate" className={SELECT} value={settings.translateTo} onChange={(e) => set('translateTo', e.target.value)} data-testid="live-translate">
                  <option value="">{t('live.translate.off')}</option>
                  {TRANSLATION_TARGETS.map((l) => (
                    <option key={l.code} value={l.code} lang={l.code}>
                      {l.label}
                    </option>
                  ))}
                </select>
                {settings.translateTo && (
                  <p className="text-xs text-muted" data-testid="live-translate-hint">
                    {!settings.language
                      ? t('live.translate.needsLanguage')
                      : translationModel
                        ? t('live.translate.hint', { size: translationModel.sizeMB })
                        : t('live.translate.unsupported')}
                  </p>
                )}
              </Field>
            </fieldset>

            <div className="space-y-4 rounded-[var(--radius-card)] border border-line bg-surface p-5">
              <Field label={t('live.style')} id="live-style">
                <select id="live-style" className={SELECT} value={settings.styleId} onChange={(e) => set('styleId', e.target.value)} data-testid="live-style">
                  {STYLE_CATEGORIES.map((cat) => (
                    <optgroup key={cat} label={t(`styles.cat.${cat}` as MessageKey)}>
                      {PRESETS.filter((p) => (p.category ?? 'clean') === cat).map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </Field>
              <Slider label={t('live.position')} value={settings.positionY} min={0.1} max={0.9} step={0.01} onChange={(v) => set('positionY', v)} format={(v) => `${Math.round(v * 100)}%`} />
              <Slider label={t('live.size')} value={settings.scale} min={0.5} max={2} step={0.05} onChange={(v) => set('scale', v)} format={(v) => `${Math.round(v * 100)}%`} />
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-7xl px-5 pb-20" aria-labelledby="live-obs-title">
          <SectionHeading id="live-obs-title" kicker="OBS" title={t('live.obs.title')} lede={t('live.obs.lede')} />
          <div className="grid gap-5 lg:grid-cols-2">
            <div className="space-y-4 rounded-[var(--radius-card)] border border-line bg-surface p-5">
              <Field label={t('live.obs.url')} id="live-obs-url">
                <div className="flex gap-2">
                  <input id="live-obs-url" readOnly value={obsUrl} className={`${SELECT} font-mono text-xs`} onFocus={(e) => e.currentTarget.select()} data-testid="live-obs-url" />
                  <Button onClick={() => void copy(obsUrl, 'live.obs.copied')} aria-label={t('live.obs.copy')} title={t('live.obs.copy')}>
                    <Copy className="size-4" aria-hidden />
                  </Button>
                </div>
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <p className="text-[13px] text-muted">{t('live.obs.bg')}</p>
                  <Segmented
                    label={t('live.obs.bg')}
                    value={settings.bg}
                    onChange={(v) => set('bg', v)}
                    options={[
                      { value: 'transparent', label: t('live.obs.bg.transparent') },
                      { value: 'green', label: t('live.obs.bg.green') },
                    ]}
                  />
                </div>
                <Field label={t('live.obs.show')} id="live-obs-show">
                  <select id="live-obs-show" className={SELECT} value={settings.show} onChange={(e) => set('show', e.target.value as OverlayShow)}>
                    <option value="both">{t('live.obs.show.both')}</option>
                    <option value="original">{t('live.obs.show.original')}</option>
                    <option value="translation">{t('live.obs.show.translation')}</option>
                  </select>
                </Field>
              </div>
              <div className="border-t border-line pt-4">
                <Toggle
                  label={t('live.obs.relay')}
                  checked={settings.relay}
                  onChange={(v) => set('relay', v)}
                  hint={t('live.obs.relayHint', { cmd: `npx opencaptions live --port ${settings.port}` })}
                />
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <label htmlFor="live-port" className="text-[13px] text-muted">
                    {t('live.obs.port')}
                  </label>
                  <input
                    id="live-port"
                    type="number"
                    min={1024}
                    max={65535}
                    value={settings.port}
                    onChange={(e) => {
                      const p = parsePort(e.target.value)
                      if (p) set('port', p)
                    }}
                    className={`${SELECT} w-28 font-mono`}
                  />
                  <span className="inline-flex items-center gap-1.5 text-xs" data-testid="live-relay-status" data-status={relayStatus}>
                    {relayStatus === 'connected' ? <Check className="size-3.5 text-emerald-500" aria-hidden /> : <Radio className="size-3.5 text-muted" aria-hidden />}
                    {t(`live.relay.${relayStatus}` as MessageKey)}
                  </span>
                </div>
              </div>
              <div className="border-t border-line pt-4">
                <Button onClick={popout} data-testid="live-popout">
                  <ExternalLink className="size-4" aria-hidden /> {t('live.obs.popout')}
                </Button>
                <p className="mt-2 text-xs text-muted">{t('live.obs.popoutHint')}</p>
              </div>
            </div>
            <ol className="space-y-3">
              {(['live.obs.step.1', 'live.obs.step.2', 'live.obs.step.3'] as const).map((k, i) => (
                <li key={k} className="flex gap-4 rounded-[var(--radius-card)] border border-line bg-surface p-5">
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-sun font-display text-base font-bold text-ink" aria-hidden>
                    {i + 1}
                  </span>
                  <p className="text-sm leading-relaxed">{t(k)}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <div className="mx-auto max-w-3xl space-y-14 px-5 pb-20">
          <section aria-labelledby="live-how-title">
            <h2 id="live-how-title" className="font-display text-[clamp(1.6rem,3.2vw,2.2rem)] font-bold leading-[1.1] tracking-[-0.03em]">
              {t('live.how.title')}
            </h2>
            {(['live.how.1', 'live.how.2', 'live.how.3'] as const).map((k) => (
              <p key={k} className="mt-4 leading-relaxed text-muted">
                {t(k)}
              </p>
            ))}
          </section>
          <section aria-labelledby="live-tips-title">
            <h2 id="live-tips-title" className="font-display text-[clamp(1.6rem,3.2vw,2.2rem)] font-bold leading-[1.1] tracking-[-0.03em]">
              {t('live.tips.title')}
            </h2>
            <ul className="mt-4 list-disc space-y-2 pl-6 leading-relaxed text-muted marker:text-sun">
              {(['live.tips.1', 'live.tips.2', 'live.tips.3', 'live.tips.4'] as const).map((k) => (
                <li key={k}>{t(k)}</li>
              ))}
            </ul>
          </section>
          <section aria-labelledby="live-faq-title">
            <SectionHeading id="live-faq-title" kicker={t('faq.kicker')} title={t('live.faq.title')} />
            <div className="divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface" data-testid="live-faq">
              {[1, 2, 3, 4, 5].map((n) => (
                <details key={n} className="oc-faq group" name="oc-live-faq">
                  <summary className="flex cursor-pointer items-center gap-4 px-5 py-4 text-left font-medium transition-colors hover:bg-raised/50">
                    <span className="flex-1">{t(`live.faq.${n}.q` as MessageKey)}</span>
                    <span className="oc-faq-chevron grid size-7 shrink-0 place-items-center rounded-full bg-raised text-muted transition-transform duration-300">
                      <Plus className="size-4" aria-hidden />
                    </span>
                  </summary>
                  <div className="oc-faq-body px-5 pb-5 text-sm leading-relaxed text-muted">{t(`live.faq.${n}.a` as MessageKey)}</div>
                </details>
              ))}
            </div>
          </section>
        </div>
      </main>

      <Footer home={home} />
    </div>
  )
}

const SELECT = 'h-10 w-full rounded-xl border border-line bg-raised px-3 text-sm text-fg focus-visible:outline-2 focus-visible:outline-sun disabled:opacity-50'

function Field({ label, id, children }: { label: string; id: string; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-[13px] text-muted">
        {label}
      </label>
      {children}
    </div>
  )
}
