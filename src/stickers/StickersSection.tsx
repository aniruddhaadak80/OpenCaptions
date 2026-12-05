import { useEffect, useRef, useState } from 'react'
import { Clock, Copy, FileUp, FlipHorizontal2, Trash2 } from 'lucide-react'
import { useT, type MessageKey } from '../i18n'
import { resolveOverlays, STICKER_ANIMATIONS, STICKER_PALETTE, type AutoEmojiMode, type Sticker, type StickerAnimation } from '../captions/overlays'
import { seek } from '../app/player'
import { formatTime } from '../lib/media'
import { setUi, uiStore, useProject, useUi } from '../state/store'
import { cx } from '../lib/cx'
import { SectionLabel, Segmented, Slider, Toggle } from '../components/ui'
import { NOTO_ANIMATED, notoKey } from './catalog'
import { addSticker, duplicateSticker, importLottieFile, patchOverlays, removeSticker, stickerLabel, updateSticker } from './actions'
import { MAX_STICKER, MIN_STICKER } from './handles'
import { loadLottieRuntime } from './usePreviewArt'

type PickerTab = 'animated' | 'emoji'

const NOTO_LICENSE = 'https://creativecommons.org/licenses/by/4.0/'
const NOTO_SOURCE = 'https://googlefonts.github.io/noto-emoji-animation/'

/** Sticker picker (animated Noto emoji, static emoji, Lottie import), keyword emoji settings and the sticker list. */
export function StickersSection() {
  const t = useT()
  const [tab, setTab] = useState<PickerTab>('animated')
  const raw = useProject((p) => p.overlays)
  const duration = useProject((p) => p.media?.duration ?? 0)
  const o = resolveOverlays(raw)
  const fileRef = useRef<HTMLInputElement>(null)
  const selectedId = useUi((u) => u.stickerId)

  return (
    <section className="space-y-3" data-testid="stickers-section">
      <SectionLabel>{t('overlay.stickers')}</SectionLabel>
      <p className="text-[11px] text-muted">{t('sticker.hint')}</p>
      <Segmented<PickerTab>
        label={t('sticker.picker')}
        value={tab}
        onChange={setTab}
        options={[
          { value: 'animated', label: t('sticker.tab.animated') },
          { value: 'emoji', label: t('sticker.tab.emoji') },
        ]}
      />
      {tab === 'animated' ? (
        <div className="grid grid-cols-8 gap-1" data-testid="sticker-animated-grid" onPointerEnter={() => void loadLottieRuntime().catch(() => undefined)}>
          {NOTO_ANIMATED.map((a) => (
            <button
              key={a.code}
              type="button"
              aria-label={t('sticker.addAnimated', { name: a.name })}
              title={a.name}
              data-testid={`sticker-anim-${a.code}`}
              onClick={() => addSticker(a.emoji, { lottie: notoKey(a.code) })}
              className="rounded-lg py-1 text-xl transition-transform hover:scale-110 hover:bg-raised focus-visible:outline-2 focus-visible:outline-sun"
            >
              {a.emoji}
            </button>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-8 gap-1">
          {STICKER_PALETTE.map((e) => (
            <button
              key={e}
              type="button"
              aria-label={t('overlay.add', { emoji: e })}
              title={t('overlay.add', { emoji: e })}
              data-testid={`sticker-add-${e}`}
              onClick={() => addSticker(e)}
              className="rounded-lg py-1 text-xl transition-transform hover:scale-110 hover:bg-raised focus-visible:outline-2 focus-visible:outline-sun"
            >
              {e}
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          data-testid="sticker-import"
          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-raised px-3 text-[13px] font-medium hover:border-sun/60 focus-visible:outline-2 focus-visible:outline-sun"
        >
          <FileUp className="size-4" aria-hidden />
          {t('sticker.import')}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          className="sr-only"
          tabIndex={-1}
          aria-label={t('sticker.import')}
          data-testid="sticker-import-input"
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) void importLottieFile(f)
          }}
        />
        <span className="text-[11px] text-muted">{t('sticker.importHint')}</span>
      </div>
      <p className="text-[11px] text-muted" data-testid="sticker-credit">
        {t('sticker.credit')}{' '}
        <a href={NOTO_SOURCE} target="_blank" rel="noopener noreferrer" className="underline hover:text-fg">
          Noto Emoji Animation
        </a>{' '}
        ·{' '}
        <a href={NOTO_LICENSE} target="_blank" rel="noopener noreferrer" className="underline hover:text-fg">
          CC BY 4.0
        </a>
      </p>

      <KeywordEmoji mode={o.autoEmoji} animated={o.animatedEmoji} />

      {o.stickers.length === 0 ? (
        <p className="text-xs text-muted">{t('overlay.empty')}</p>
      ) : (
        <ul className="space-y-2" data-testid="sticker-list">
          {o.stickers.map((s) => (
            <StickerItem key={s.id} s={s} label={stickerLabel(s, o)} duration={duration} selected={s.id === selectedId} />
          ))}
        </ul>
      )}
    </section>
  )
}

function KeywordEmoji({ mode, animated }: { mode: AutoEmojiMode; animated: boolean }) {
  const t = useT()
  return (
    <div className="space-y-2 rounded-xl border border-line p-2.5" data-testid="keyword-emoji">
      <p className="text-[13px] font-medium">{t('sticker.keyword')}</p>
      <Segmented<AutoEmojiMode>
        label={t('sticker.keyword')}
        value={mode}
        onChange={(v) => patchOverlays((x) => ({ ...x, autoEmoji: v }))}
        options={[
          { value: 'style', label: t('sticker.keyword.style') },
          { value: 'on', label: t('sticker.keyword.on') },
          { value: 'off', label: t('sticker.keyword.off') },
        ]}
      />
      <Toggle label={t('sticker.animateKeyword')} hint={t('sticker.animateKeywordHint')} checked={animated} onChange={(v) => patchOverlays((x) => ({ ...x, animatedEmoji: v }))} />
      <p className="text-[11px] text-muted">{t('sticker.perWordHint')}</p>
    </div>
  )
}

function StickerItem({ s, label, duration, selected }: { s: Sticker; label: string; duration: number; selected: boolean }) {
  const t = useT()
  const ref = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView?.({ block: 'nearest' })
  }, [selected])
  const end = s.end ?? duration
  const iconBtn = 'grid size-7 place-items-center rounded-lg text-muted hover:bg-surface hover:text-fg focus-visible:outline-2 focus-visible:outline-sun'
  return (
    <li
      ref={ref}
      className={cx('space-y-2 rounded-xl border bg-raised/60 p-2.5', selected ? 'border-sun' : 'border-line')}
      data-testid="sticker-item"
      data-selected={selected ? 'true' : undefined}
    >
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="flex min-w-0 items-center gap-1.5 text-start"
          onClick={() => {
            setUi({ stickerId: s.id })
            seek(s.start + 0.01)
          }}
          aria-pressed={selected}
        >
          {/* The accessible name starts with what the sticker is and still contains the visible text (WCAG 2.5.3). */}
          <span className="sr-only">{t('sticker.select', { name: label, from: formatTime(s.start) })}</span>
          <span className="text-2xl" aria-hidden="true">
            {s.lottie?.startsWith('lottie:') ? '🎞️' : s.content}
          </span>
          {s.lottie && <span className="rounded bg-fuchsia-500/20 px-1 text-[10px] font-semibold text-fuchsia-900 dark:text-fuchsia-100">{t('sticker.animatedBadge')}</span>}
          <span className="truncate font-mono text-[11px] text-muted">
            {formatTime(s.start)} – {formatTime(end)}
          </span>
        </button>
        <div className="ms-auto flex items-center gap-0.5">
          <button
            type="button"
            title={t('overlay.toPlayhead')}
            aria-label={t('overlay.toPlayhead')}
            className={iconBtn}
            onClick={() => {
              const len = end - s.start
              const start = uiStore.get().time
              updateSticker(s.id, { start, end: s.end == null ? null : start + len })
            }}
          >
            <Clock className="size-3.5" />
          </button>
          <button type="button" title={t('sticker.flip')} aria-label={t('sticker.flip')} aria-pressed={!!s.flip} className={iconBtn} onClick={() => updateSticker(s.id, { flip: !s.flip })}>
            <FlipHorizontal2 className="size-3.5" />
          </button>
          <button type="button" title={t('sticker.duplicate')} aria-label={t('sticker.duplicate')} className={iconBtn} onClick={() => duplicateSticker(s.id)}>
            <Copy className="size-3.5" />
          </button>
          <button
            type="button"
            title={t('overlay.remove')}
            aria-label={t('overlay.remove')}
            data-testid="sticker-remove"
            className="grid size-7 place-items-center rounded-lg text-muted hover:bg-cut/10 hover:text-cut focus-visible:outline-2 focus-visible:outline-sun"
            onClick={() => removeSticker(s.id)}
          >
            <Trash2 className="size-3.5" />
          </button>
        </div>
      </div>
      <label className="flex items-center justify-between gap-2 text-[13px] text-muted">
        {t('overlay.anim')}
        <select
          value={s.animation}
          onChange={(e) => updateSticker(s.id, { animation: e.target.value as StickerAnimation })}
          className="h-8 rounded-lg border border-line bg-surface px-2 text-xs text-fg"
        >
          {STICKER_ANIMATIONS.map((a) => (
            <option key={a} value={a}>
              {t(`overlay.anim.${a}` as MessageKey)}
            </option>
          ))}
        </select>
      </label>
      <Slider label={t('overlay.size')} value={s.size} min={MIN_STICKER} max={MAX_STICKER} onChange={(v) => updateSticker(s.id, { size: v }, `st-size-${s.id}`)} format={(v) => `${Math.round(v * 100)}%`} />
      <Slider
        label={t('sticker.rotation')}
        value={s.rotate ?? 0}
        min={-180}
        max={180}
        step={1}
        onChange={(v) => updateSticker(s.id, { rotate: v }, `st-rot-${s.id}`)}
        format={(v) => `${Math.round(v)}°`}
      />
      <Slider
        label={t('overlay.length')}
        value={Math.min(10, end - s.start)}
        min={0.3}
        max={10}
        step={0.1}
        onChange={(v) => updateSticker(s.id, { end: s.start + v }, `st-len-${s.id}`)}
        format={(v) => t('overlay.seconds', { n: v.toFixed(1) })}
      />
      {s.lottie && (
        <>
          <Slider
            label={t('sticker.speed')}
            value={s.speed ?? 1}
            min={0.25}
            max={3}
            step={0.05}
            onChange={(v) => updateSticker(s.id, { speed: v }, `st-speed-${s.id}`)}
            format={(v) => `${v.toFixed(2)}×`}
          />
          <Toggle label={t('sticker.loop')} checked={s.loop !== false} onChange={(v) => updateSticker(s.id, { loop: v })} />
        </>
      )}
    </li>
  )
}
