import { useEffect, useId, useRef, useState } from 'react'
import { AudioLines, Bell, Download, Loader2, Play, Scissors, Square, Trash2, Wand2 } from 'lucide-react'
import { toast } from '../../app/toast'
import { useT } from '../../i18n'
import { useProject } from '../../state/store'
import { Button, Dialog } from '../../components/ui'
import { applyFix, beepFix, cutInstead, generateVoiceFix, WordFixError, type FixDraft, type FixSpan } from '../actions'
import { cancelVoiceDownload, deleteVoiceModel, downloadVoiceModel, refreshVoiceModel, useWordFixEngine } from '../engine'
import { voiceLanguageSupported, WORDFIX_MODEL } from '../model'
import { MAX_FIX_CHARS } from '../types'

/**
 * Text edit → "Fix word with AI voice": retype the selected words, regenerate them in the
 * speaker's own voice on this device (after an explicit model download and consent), or fall back
 * to cutting or bleeping them.
 */
export function WordFixDialog({ span, open, onClose }: { span: FixSpan | null; open: boolean; onClose: () => void }) {
  const t = useT()
  const words = useProject((p) => p.words)
  const language = useProject((p) => p.language)
  const engine = useWordFixEngine((s) => s)
  const original = span ? words.slice(span.from, span.to + 1).map((w) => w.text).join(' ') : ''
  const [text, setText] = useState(original)
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [draft, setDraft] = useState<FixDraft | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  const abort = useRef<AbortController | null>(null)
  const player = useRef<{ ctx: AudioContext; node: AudioBufferSourceNode } | null>(null)
  const inputId = useId()
  const consentId = useId()

  const supported = voiceLanguageSupported(language)
  const ready = engine.status === 'ready' || engine.status === 'cached'

  // The dialog is mounted per selection (keyed by the caller), so its state starts fresh each time.
  useEffect(() => {
    if (open) void refreshVoiceModel()
  }, [open])

  const stopPreview = () => {
    if (!player.current) return
    try {
      player.current.node.stop()
    } catch {
      /* already stopped */
    }
    void player.current.ctx.close().catch(() => undefined)
    player.current = null
    setPlaying(false)
  }
  useEffect(() => () => stopPreview(), [])

  const close = () => {
    abort.current?.abort()
    stopPreview()
    onClose()
  }

  const describe = (e: unknown): string => {
    if (e instanceof WordFixError) return t(`wordfix.err.${e.code}`)
    return t('wordfix.err.generic', { message: (e as Error)?.message ?? String(e) })
  }

  const generate = async () => {
    if (!span) return
    setError(null)
    setDraft(null)
    setBusy(true)
    abort.current = new AbortController()
    try {
      setDraft(await generateVoiceFix(span, text, undefined, abort.current.signal))
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError(describe(e))
    } finally {
      setBusy(false)
      abort.current = null
    }
  }

  const play = () => {
    if (!draft) return
    stopPreview()
    try {
      const ctx = new AudioContext()
      const buf = ctx.createBuffer(1, draft.audio.length, draft.sampleRate)
      buf.copyToChannel(new Float32Array(draft.audio), 0)
      const node = ctx.createBufferSource()
      node.buffer = buf
      node.connect(ctx.destination)
      node.onended = () => stopPreview()
      node.start()
      player.current = { ctx, node }
      setPlaying(true)
    } catch {
      setPlaying(false)
    }
  }

  const finish = (d: FixDraft, message: string) => {
    if (!applyFix(d)) {
      setError(t('wordfix.err.stale'))
      return
    }
    toast(message, { kind: 'success' })
    close()
  }

  const beep = () => {
    if (!span) return
    try {
      const d = beepFix(span, text)
      finish(d, t('wordfix.toast.beep'))
    } catch (e) {
      setError(describe(e))
    }
  }

  const cut = () => {
    if (!span) return
    cutInstead(span)
    toast(t('wordfix.toast.cut'), { kind: 'success' })
    close()
  }

  const pct = engine.progress ? Math.round(engine.progress.progress * 100) : 0
  const sizeGb = (WORDFIX_MODEL.sizeMb / 1000).toFixed(1)
  const canGenerate = !!span && supported && ready && consent && !!text.trim() && !busy

  return (
    <Dialog open={open} onClose={close} title={t('wordfix.title')}>
      <div className="space-y-4" data-testid="wordfix-dialog">
        <p className="text-sm text-muted">{t('wordfix.lede')}</p>
        <div className="space-y-1.5">
          <p className="text-xs text-muted">
            {t('wordfix.was')} <span className="font-medium text-fg" data-testid="wordfix-original">{original}</span>
          </p>
          <label htmlFor={inputId} className="block text-[13px] font-medium">
            {t('wordfix.text')}
          </label>
          <input
            id={inputId}
            value={text}
            maxLength={MAX_FIX_CHARS}
            onChange={(e) => {
              setText(e.target.value)
              setDraft(null)
            }}
            className="h-10 w-full rounded-xl border border-line bg-raised px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-sun"
            data-testid="wordfix-text"
            autoComplete="off"
            spellCheck
          />
        </div>

        {/* The voice model: opt-in download, licence and size up front. */}
        <section className="space-y-2 rounded-2xl border border-line p-3" aria-labelledby={`${inputId}-model`} data-testid="wordfix-model">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 id={`${inputId}-model`} className="text-[13px] font-medium">
                {t('wordfix.model', { name: WORDFIX_MODEL.name })}
              </h3>
              <p className="text-xs text-muted">{t('wordfix.model.d', { license: WORDFIX_MODEL.license, size: sizeGb })}</p>
            </div>
            <span className="shrink-0 rounded-full bg-raised px-2 py-0.5 text-[11px] text-muted" data-testid="wordfix-status" aria-live="polite">
              {engine.status === 'downloading'
                ? t('wordfix.status.downloading', { pct })
                : ready
                  ? t('wordfix.status.ready')
                  : t('wordfix.status.absent')}
            </span>
          </div>
          {!supported && <p className="text-xs text-fg" data-testid="wordfix-language">{t('wordfix.englishOnly')}</p>}
          {supported && !ready && engine.status !== 'downloading' && (
            <Button size="sm" onClick={() => void downloadVoiceModel()} data-testid="wordfix-download">
              <Download className="size-3.5" />
              {t('wordfix.download', { size: sizeGb })}
            </Button>
          )}
          {engine.status === 'downloading' && (
            <div className="flex items-center gap-2">
              <progress className="h-1.5 flex-1 accent-sun" max={100} value={pct} aria-label={t('wordfix.status.downloading', { pct })} />
              <Button size="sm" variant="ghost" onClick={cancelVoiceDownload}>
                {t('common.cancel')}
              </Button>
            </div>
          )}
          {ready && (
            <button type="button" className="inline-flex items-center gap-1 text-[11px] text-muted hover:text-fg" onClick={() => void deleteVoiceModel()} data-testid="wordfix-delete">
              <Trash2 className="size-3" />
              {t('wordfix.deleteModel')}
            </button>
          )}
          {engine.error && (
            <p className="text-xs text-cut" data-testid="wordfix-model-error">
              {t('wordfix.err.download', { message: engine.error })}
            </p>
          )}
        </section>

        {supported && (
          <label htmlFor={consentId} className="flex cursor-pointer items-start gap-2 text-[13px]">
            <input id={consentId} type="checkbox" className="mt-0.5 size-4 accent-sun" checked={consent} onChange={(e) => setConsent(e.target.checked)} data-testid="wordfix-consent" />
            <span>{t('wordfix.consent')}</span>
          </label>
        )}
        <p className="text-xs text-muted">{t('wordfix.label')}</p>

        {error && (
          <p role="alert" className="rounded-xl bg-cut/10 px-3 py-2 text-sm text-cut" data-testid="wordfix-error">
            {error}
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          {!draft ? (
            <Button variant="primary" onClick={() => void generate()} disabled={!canGenerate} data-testid="wordfix-generate">
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Wand2 className="size-4" />}
              {busy ? t('wordfix.generating') : t('wordfix.generate')}
            </Button>
          ) : (
            <>
              <Button onClick={playing ? stopPreview : play} data-testid="wordfix-play">
                {playing ? <Square className="size-4" /> : <Play className="size-4" />}
                {playing ? t('wordfix.stop') : t('wordfix.play')}
              </Button>
              <Button variant="primary" onClick={() => finish(draft, t('wordfix.toast.voice'))} data-testid="wordfix-apply">
                <AudioLines className="size-4" />
                {t('wordfix.apply')}
              </Button>
            </>
          )}
        </div>

        {/* Always available, and the way forward when the model is not. */}
        <div className="border-t border-line pt-3" data-testid="wordfix-fallback">
          <p className="mb-2 text-xs text-muted">{ready && supported ? t('wordfix.fallback') : t('wordfix.fallback.needed')}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="danger" onClick={cut} disabled={!span} data-testid="wordfix-cut">
              <Scissors className="size-3.5" />
              {t('wordfix.cut')}
            </Button>
            <Button size="sm" onClick={beep} disabled={!span || !text.trim()} data-testid="wordfix-beep">
              <Bell className="size-3.5" />
              {t('wordfix.beep')}
            </Button>
          </div>
        </div>
      </div>
    </Dialog>
  )
}
