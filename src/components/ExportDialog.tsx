import { useEffect, useRef, useState } from 'react'
import { Download, FileText, Film, RefreshCcw, ShieldCheck } from 'lucide-react'
import { DEFAULT_EXPORT, exportSubtitles, exportVideo, type ExportOptions, type ExportProgress, type SubtitleFormat } from '../export'
import { useT, type MessageKey } from '../i18n'
import { downloadBlob, formatBytes, safeFileName } from '../lib/media'
import { getMedia } from '../state/media'
import { getProject, setUi, useProject, useUi } from '../state/store'
import { outputSize } from '../render/frame'
import { pause } from '../app/player'
import { friendlyErrorKey } from '../app/errors'
import { Button, Dialog, SectionLabel, Segmented, Toggle } from './ui'

type Result = { url: string; blob: Blob; encoder: string; ms: number }

export function ExportDialog() {
  const t = useT()
  const open = useUi((s) => s.dialog === 'export')
  const name = useProject((p) => p.name)
  const media = useProject((p) => p.media)
  const aspect = useProject((p) => p.reframe.aspect)
  const hasWords = useProject((p) => p.words.length > 0)
  const [opts, setOpts] = useState<ExportOptions>(DEFAULT_EXPORT)
  const [progress, setProgress] = useState<ExportProgress | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const [error, setError] = useState<string | null>(null)
  const abort = useRef<AbortController | null>(null)

  useEffect(() => () => {
    if (result) URL.revokeObjectURL(result.url)
  }, [result])

  const close = () => {
    abort.current?.abort()
    setProgress(null)
    setError(null)
    setUi({ dialog: null })
  }

  const start = async () => {
    const p = getProject()
    const m = getMedia()
    if (!p || !m) return
    pause()
    setError(null)
    setResult(null)
    abort.current = new AbortController()
    setProgress({ phase: 'prepare', progress: 0 })
    const t0 = performance.now()
    try {
      const { blob, encoder } = await exportVideo(p, m.blob, opts, setProgress, abort.current.signal)
      setResult({ blob, encoder, url: URL.createObjectURL(blob), ms: performance.now() - t0 })
    } catch (e) {
      if ((e as Error).name !== 'AbortError') {
        const key = friendlyErrorKey(e)
        setError(key ? t(key) : t('error.generic', { message: (e as Error).message }))
      }
    } finally {
      setProgress(null)
    }
  }

  const subs = (format: SubtitleFormat) => {
    const p = getProject()
    if (!p) return
    const { text, mime } = exportSubtitles(p, format)
    downloadBlob(new Blob([text], { type: mime }), `${safeFileName(p.name)}.${format}`)
  }

  const size = media ? outputSize(aspect, media.width, media.height, opts.resolution) : null
  const overall = progress
    ? progress.phase === 'prepare'
      ? 0.01
      : progress.phase === 'audio'
        ? 0.02 + progress.progress * 0.05
        : progress.phase === 'video'
          ? 0.07 + progress.progress * 0.88
          : 0.95 + progress.progress * 0.05
    : 0

  return (
    <Dialog open={open} onClose={close} title={t('export.title')} wide>
      {progress ? (
        <div className="py-6" aria-live="polite" data-testid="export-progress">
          <div className="mb-3 flex items-end justify-between">
            <div>
              <div className="font-display text-4xl font-semibold tabular-nums">{Math.round(overall * 100)}%</div>
              <div className="text-sm text-muted">{progress.detail ?? t(`export.phase.${progress.phase}` as MessageKey)}</div>
            </div>
            {progress.fps != null && (
              <div className="text-right font-mono text-xs text-muted tabular-nums">
                {progress.fps.toFixed(0)} fps
                {progress.eta != null && <div>{t('export.left', { s: Math.ceil(progress.eta) })}</div>}
              </div>
            )}
          </div>
          <div className="h-3 overflow-hidden rounded-full bg-raised">
            <div
              className="h-full rounded-full bg-[linear-gradient(90deg,#facc15,#f97316,#ec4899,#facc15)] bg-[length:200%_100%] animate-shimmer transition-[width] duration-200"
              style={{ width: `${Math.max(2, overall * 100)}%` }}
            />
          </div>
          <div className="mt-6 flex justify-end">
            <Button variant="ghost" onClick={() => abort.current?.abort()}>
              {t('common.cancel')}
            </Button>
          </div>
        </div>
      ) : result ? (
        <div className="space-y-4" data-testid="export-done">
          <div className="flex items-center gap-3">
            <div className="grid size-10 place-items-center rounded-full bg-emerald-500/15 text-emerald-500">
              <ShieldCheck className="size-5" />
            </div>
            <div>
              <div className="font-semibold">{t('export.done')}</div>
              <div className="text-xs text-muted">
                {formatBytes(result.blob.size)} · {(result.ms / 1000).toFixed(1)}s · {t('export.via', { encoder: result.encoder === 'webcodecs' ? 'WebCodecs' : 'ffmpeg.wasm' })}
              </div>
            </div>
          </div>
          <video
            src={result.url}
            controls
            playsInline
            onLoadedMetadata={(e) => (e.currentTarget.currentTime = Math.min(4.5, e.currentTarget.duration / 2))}
            className="mx-auto max-h-[46vh] rounded-2xl bg-black"
          />
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" size="lg" onClick={() => downloadBlob(result.blob, `${safeFileName(name)}.mp4`)} data-testid="download-mp4">
              <Download className="size-4" /> {t('export.download')}
            </Button>
            <Button size="lg" variant="ghost" onClick={() => setResult(null)}>
              <RefreshCcw className="size-4" /> {t('export.again')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="grid gap-6 sm:grid-cols-[1fr_auto]">
          <div className="space-y-5">
            <section className="space-y-3">
              <SectionLabel>
                <Film className="mr-1 inline size-3.5" /> {t('export.video')}
              </SectionLabel>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="mb-1.5 text-[13px] text-muted">{t('export.resolution')}</div>
                  <Segmented
                    label={t('export.resolution')}
                    value={String(opts.resolution) as '720' | '1080'}
                    onChange={(v) => setOpts((o) => ({ ...o, resolution: Number(v) as 720 | 1080 }))}
                    options={[
                      { value: '720', label: '720p' },
                      { value: '1080', label: '1080p' },
                    ]}
                  />
                </div>
                <div>
                  <div className="mb-1.5 text-[13px] text-muted">{t('export.fps')}</div>
                  <Segmented
                    label={t('export.fps')}
                    value={String(opts.fps) as '24' | '30' | '60'}
                    onChange={(v) => setOpts((o) => ({ ...o, fps: Number(v) as 24 | 30 | 60 }))}
                    options={[
                      { value: '24', label: '24' },
                      { value: '30', label: '30' },
                      { value: '60', label: '60' },
                    ]}
                  />
                </div>
              </div>
              <Toggle label={t('export.burn')} checked={opts.captions} onChange={(v) => setOpts((o) => ({ ...o, captions: v }))} />
              <div>
                <div className="mb-1.5 text-[13px] text-muted">{t('export.encoder')}</div>
                <Segmented
                  label={t('export.encoder')}
                  value={opts.engine}
                  onChange={(v) => setOpts((o) => ({ ...o, engine: v }))}
                  options={[
                    { value: 'auto', label: t('export.encoder.auto') },
                    { value: 'webcodecs', label: 'WebCodecs' },
                    { value: 'ffmpeg', label: 'ffmpeg.wasm' },
                  ]}
                />
              </div>
            </section>
            {error && (
              <p role="alert" className="rounded-xl bg-cut/10 px-3 py-2 text-sm text-cut">
                {error}
              </p>
            )}
            <Button variant="primary" size="lg" className="w-full" onClick={start} disabled={!media} data-testid="export-start">
              <Download className="size-4" /> {t('export.start')} {size && <span className="font-mono text-xs opacity-70">{size.width}×{size.height}</span>}
            </Button>
            <p className="text-center text-xs text-muted">{t('export.noWatermark')}</p>
          </div>
          <section className="sm:w-44 sm:border-l sm:border-line sm:pl-6">
            <SectionLabel>
              <FileText className="mr-1 inline size-3.5" /> {t('export.subtitles')}
            </SectionLabel>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-1">
              {(['srt', 'vtt', 'ass', 'json'] as const).map((f) => (
                <Button key={f} size="sm" onClick={() => subs(f)} disabled={!hasWords} data-testid={`export-${f}`}>
                  .{f.toUpperCase()}
                </Button>
              ))}
            </div>
          </section>
        </div>
      )}
    </Dialog>
  )
}
