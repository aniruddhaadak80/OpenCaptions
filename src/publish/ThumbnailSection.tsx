import { useEffect, useId, useRef, useState } from 'react'
import { Camera, Download, ImageIcon, Loader2, ScanFace, X } from 'lucide-react'
import { useEdit } from '../app/useEdit'
import { ensureFont } from '../captions/fonts'
import { Button, SectionLabel, Segmented } from '../components/ui'
import { useT, type MessageKey } from '../i18n'
import { cx } from '../lib/cx'
import { downloadBlob, formatTime, safeFileName } from '../lib/media'
import { getMedia } from '../state/media'
import { getProject, uiStore, useProject } from '../state/store'
import { hookTitleFor } from '../templates/actions'
import { drawThumbnail, LOOK_SPECS, THUMB_LOOKS, THUMB_SIZES, type FaceInfo, type ThumbFormat, type ThumbLook, type ThumbPosition } from './thumbnail'
import { findBestFrames, grabFrame, type FrameCandidate } from './thumbnail-frames'

interface Picked {
  time: number
  face: FaceInfo | null
  image: HTMLCanvasElement
  width: number
  height: number
}

/** Pick the best frame, add a hook title, export PNG 1280×720 and 1080×1920 (AI panel; keyed by project id). */
export function ThumbnailSection() {
  const t = useT()
  const hasMedia = useProject((p) => !!p.media)
  const name = useProject((p) => p.name)
  const edit = useEdit()
  const [candidates, setCandidates] = useState<FrameCandidate[] | null>(null)
  const [picked, setPicked] = useState<Picked | null>(null)
  const [title, setTitle] = useState(() => {
    const p = getProject()
    return p ? hookTitleFor(p) : ''
  })
  const [look, setLook] = useState<ThumbLook>('bold')
  const [position, setPosition] = useState<ThumbPosition>('bottom')
  const [format, setFormat] = useState<ThumbFormat>('landscape')
  const [busy, setBusy] = useState<{ abort: AbortController; pct: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const alive = useRef(true)
  const titleId = useId()

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const pick = async (time: number, face: FaceInfo | null) => {
    const media = getMedia()
    if (!media) return
    try {
      const f = await grabFrame(media.blob, time)
      if (alive.current) setPicked({ time, face, ...f })
    } catch (err) {
      if (alive.current) setError((err as Error).message)
    }
  }

  const find = async () => {
    const media = getMedia()
    const duration = getProject()?.media?.duration ?? 0
    if (!media || !duration) return
    const abort = new AbortController()
    setError(null)
    setBusy({ abort, pct: 0 })
    try {
      const list = await findBestFrames(media.blob, duration, edit.kept, {
        n: 16,
        signal: abort.signal,
        onProgress: (p) => alive.current && setBusy((b) => (b ? { ...b, pct: Math.round(p * 100) } : b)),
      })
      if (!alive.current) return
      setCandidates(list.slice(0, 6))
      if (list[0]) await pick(list[0].time, list[0].face)
    } catch (err) {
      if (alive.current && (err as Error).name !== 'AbortError') setError((err as Error).message)
    } finally {
      if (alive.current) setBusy(null)
    }
  }

  // Redraw the preview whenever anything changes (fonts load first so the canvas never shows a fallback face).
  useEffect(() => {
    const c = canvasRef.current
    const ctx = c?.getContext('2d')
    if (!c || !ctx) return
    let cancelled = false
    const spec = LOOK_SPECS[look]
    void ensureFont(spec.family, spec.weight, title || 'Aa').then(() => {
      if (cancelled) return
      drawThumbnail(ctx, {
        frame: picked?.image ?? null,
        frameW: picked?.width ?? 0,
        frameH: picked?.height ?? 0,
        width: c.width,
        height: c.height,
        title,
        look,
        position,
        focus: picked?.face ? { x: picked.face.x, y: picked.face.y } : undefined,
      })
    })
    return () => {
      cancelled = true
    }
  }, [picked, title, look, position, format])

  const exportPng = async (fmt: ThumbFormat) => {
    const size = THUMB_SIZES[fmt]
    const c = document.createElement('canvas')
    c.width = size.width
    c.height = size.height
    const ctx = c.getContext('2d')
    if (!ctx) return
    const spec = LOOK_SPECS[look]
    await ensureFont(spec.family, spec.weight, title || 'Aa')
    drawThumbnail(ctx, {
      frame: picked?.image ?? null,
      frameW: picked?.width ?? 0,
      frameH: picked?.height ?? 0,
      width: size.width,
      height: size.height,
      title,
      look,
      position,
      focus: picked?.face ? { x: picked.face.x, y: picked.face.y } : undefined,
    })
    const blob = await new Promise<Blob | null>((resolve) => c.toBlob(resolve, 'image/png'))
    if (blob) downloadBlob(blob, `${safeFileName(name || 'thumbnail')}-thumbnail-${size.width}x${size.height}.png`)
  }

  const preview = format === 'landscape' ? { w: 272, h: 153 } : { w: 136, h: 242 }

  return (
    <section className="space-y-3" data-testid="thumbnail-section" aria-labelledby={`${titleId}-h`}>
      <div id={`${titleId}-h`}>
        <SectionLabel>{t('publish.thumb.title')}</SectionLabel>
      </div>
      <p className="text-xs text-muted">{t('publish.thumb.intro')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" disabled={!hasMedia || !!busy} onClick={() => void find()} data-testid="thumb-find">
          <ScanFace className="size-4" /> {t('publish.thumb.find')}
        </Button>
        <Button
          variant="ghost"
          disabled={!hasMedia || !!busy}
          data-testid="thumb-current"
          onClick={() => void pick(uiStore.get().time, null)}
        >
          <Camera className="size-4" /> {t('publish.thumb.current')}
        </Button>
        {busy && (
          <span className="flex items-center gap-2 text-xs text-muted" role="status" data-testid="thumb-progress">
            <Loader2 className="size-4 animate-spin text-sun" aria-hidden /> {t('publish.thumb.scanning', { pct: busy.pct })}
            <button type="button" className="text-muted hover:text-fg" onClick={() => busy.abort.abort()} aria-label={t('common.cancel')}>
              <X className="size-4" />
            </button>
          </span>
        )}
      </div>
      {error && <p className="rounded-lg bg-cut/10 px-3 py-2 text-xs text-cut">{error}</p>}

      {candidates && candidates.length > 0 && (
        <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label={t('publish.thumb.frames')} data-testid="thumb-candidates">
          {candidates.map((c, i) => (
            <button
              key={c.time}
              type="button"
              role="radio"
              aria-checked={picked?.time === c.time}
              aria-label={t('publish.thumb.frame', { n: i + 1, time: formatTime(c.time), score: Math.round(c.score * 100) })}
              onClick={() => void pick(c.time, c.face)}
              className={cx(
                'relative overflow-hidden rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sun',
                picked?.time === c.time ? 'ring-2 ring-sun' : 'ring-1 ring-line hover:ring-fg/30',
              )}
            >
              <img src={c.preview} alt="" className="block aspect-video w-full object-cover" />
              <span className="absolute bottom-0.5 right-0.5 rounded bg-black/70 px-1 font-mono text-[10px] text-white">
                {Math.round(c.score * 100)}
                {c.face ? ' ☺' : ''}
              </span>
            </button>
          ))}
        </div>
      )}

      <div className="space-y-1">
        <label htmlFor={titleId} className="block text-[13px] text-muted">
          {t('publish.thumb.hook')}
        </label>
        <input
          id={titleId}
          value={title}
          maxLength={80}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={t('publish.thumb.hookPlaceholder')}
          data-testid="thumb-title"
          className="h-9 w-full rounded-xl border border-line bg-raised px-3 text-sm outline-none focus:ring-2 focus:ring-sun/60"
        />
      </div>
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t('publish.thumb.look')}>
        {THUMB_LOOKS.map((l) => (
          <button
            key={l}
            type="button"
            role="radio"
            aria-checked={look === l}
            data-testid={`thumb-look-${l}`}
            onClick={() => setLook(l)}
            className={cx('rounded-full px-3 py-1 text-xs font-medium transition-colors', look === l ? 'bg-sun text-ink' : 'bg-raised text-muted hover:text-fg')}
          >
            {t(`publish.thumb.look.${l}` as MessageKey)}
          </button>
        ))}
      </div>
      <Segmented<ThumbPosition>
        label={t('publish.thumb.position')}
        value={position}
        onChange={setPosition}
        options={[
          { value: 'top', label: t('publish.thumb.top') },
          { value: 'bottom', label: t('publish.thumb.bottom') },
        ]}
      />
      <Segmented<ThumbFormat>
        label={t('publish.thumb.format')}
        value={format}
        onChange={setFormat}
        options={[
          { value: 'landscape', label: '16:9' },
          { value: 'portrait', label: '9:16' },
        ]}
      />
      <div className="grid place-items-center rounded-xl border border-line bg-raised/60 p-2">
        <canvas
          key={format}
          ref={canvasRef}
          width={THUMB_SIZES[format].width / 2}
          height={THUMB_SIZES[format].height / 2}
          style={{ width: preview.w, height: preview.h }}
          className="max-w-full rounded-lg"
          role="img"
          aria-label={t('publish.thumb.preview')}
          data-testid="thumb-canvas"
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={!picked} onClick={() => void exportPng('landscape')} data-testid="thumb-export-landscape">
          <Download className="size-3.5" /> PNG 1280×720
        </Button>
        <Button size="sm" disabled={!picked} onClick={() => void exportPng('portrait')} data-testid="thumb-export-portrait">
          <ImageIcon className="size-3.5" /> PNG 1080×1920
        </Button>
      </div>
    </section>
  )
}
