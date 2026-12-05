import { memo, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { AudioLines, Check, Download, FileUp, Music, Save, Search, Smartphone, Trash2, ZoomIn } from 'lucide-react'
import { platformLabel } from '../app/safe-zone-actions'
import { getPreset } from '../captions/presets'
import { DEFAULT_OVERLAYS, type Overlays } from '../captions/overlays'
import type { BrandKit } from '../captions/types'
import { DemoCanvas } from '../components/DemoCanvas'
import { Button } from '../components/ui'
import { useT, type MessageKey } from '../i18n'
import { cx } from '../lib/cx'
import { useProject } from '../state/store'
import { searchTemplates } from './apply'
import { applyTemplateNow, saveCurrentAsTemplate } from './actions'
import { BUILTIN_TEMPLATES } from './builtins'
import {
  deleteTemplate,
  listSavedTemplates,
  MAX_TEMPLATE_FILE_BYTES,
  parseTemplateFile,
  saveTemplate,
  subscribeTemplates,
  templateFile,
  templateFileName,
} from './io'
import { NICHES, type Template } from './types'
import { useTemplateText } from './text'


type Filter = Template['niche'] | 'all' | 'mine'

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** One-click full looks: caption style + overlays + zoom + SFX + music + safe zone. */
export function TemplateGallery() {
  const t = useT()
  const text = useTemplateText()
  const activeId = useProject((p) => p.templateId ?? null)
  const saved = useSyncExternalStore(subscribeTemplates, listSavedTemplates, listSavedTemplates)
  const all = useMemo(() => [...BUILTIN_TEMPLATES, ...saved], [saved])
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [live, setLive] = useState<string | null>(null)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const [name, setName] = useState('')
  const importRef = useRef<HTMLInputElement>(null)
  const nameId = useId()

  const shown = useMemo(
    () => searchTemplates(all, query, { niche: filter, extra: (tpl) => `${text.name(tpl)} ${text.tagline(tpl)} ${text.niche(tpl.niche)}` }),
    // text.* read the current locale; `t` changes identity with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [all, query, filter, t],
  )
  const chips: { id: Filter; label: string }[] = [
    { id: 'all', label: t('templates.all') },
    ...(saved.length ? [{ id: 'mine' as Filter, label: t('templates.mine') }] : []),
    ...NICHES.map((n) => ({ id: n as Filter, label: text.niche(n) })),
  ]

  const apply = (tpl: Template) => {
    applyTemplateNow(tpl)
    setNote({ ok: true, text: t('templates.applied', { name: text.name(tpl) }) })
  }

  const onImport = async (file: File) => {
    if (file.size > MAX_TEMPLATE_FILE_BYTES) {
      setNote({ ok: false, text: t('templates.importError.size') })
      return
    }
    const res = parseTemplateFile(await file.text())
    if (!res.ok) {
      setNote({ ok: false, text: t(`templates.importError.${res.error}` as MessageKey) })
      return
    }
    const added = res.templates.map((x) => saveTemplate(x))
    if (added.length === 1) applyTemplateNow(added[0])
    setFilter('mine')
    setNote({ ok: true, text: t('templates.imported', { count: added.length }) })
  }

  return (
    <div className="space-y-3" data-testid="template-gallery">
      <p className="text-xs text-muted">{t('templates.intro')}</p>
      <label className="relative block">
        <span className="sr-only">{t('templates.search')}</span>
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('templates.searchPlaceholder', { count: all.length })}
          data-testid="template-search"
          className="h-10 w-full rounded-xl border border-line bg-raised pl-9 pr-3 text-sm outline-none focus:ring-2 focus:ring-sun/60"
        />
      </label>
      <div className="oc-scroll -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" role="group" aria-label={t('templates.filter')}>
        {chips.map((c) => (
          <button
            key={c.id}
            type="button"
            aria-pressed={filter === c.id}
            data-testid={`template-filter-${c.id}`}
            onClick={() => setFilter(c.id)}
            className={cx(
              'shrink-0 rounded-full px-3 py-1 text-xs font-medium transition-colors',
              filter === c.id ? 'bg-sun text-ink' : 'bg-raised text-muted hover:text-fg',
            )}
          >
            {c.label}
          </button>
        ))}
      </div>
      <div className="text-[11px] text-muted" aria-live="polite">
        {t('templates.count', { count: shown.length })}
      </div>
      {note && (
        <p
          role="status"
          data-testid="template-note"
          className={cx('rounded-lg px-3 py-2 text-xs', note.ok ? 'bg-sun/10 text-fg' : 'bg-cut/10 text-cut')}
        >
          {note.text}
        </p>
      )}
      {shown.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line px-3 py-6 text-center text-sm text-muted" data-testid="template-empty">
          {t('templates.none')}
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-3" role="radiogroup" aria-label={t('templates.title')}>
          {shown.map((tpl) => (
            <TemplateCard
              key={tpl.id}
              tpl={tpl}
              name={text.name(tpl)}
              tagline={text.tagline(tpl)}
              active={tpl.id === activeId}
              live={live === tpl.id || tpl.id === activeId}
              onLive={(on) => setLive((v) => (on ? tpl.id : v === tpl.id ? null : v))}
              onApply={() => apply(tpl)}
              onDelete={
                tpl.builtin
                  ? undefined
                  : () => {
                      deleteTemplate(tpl.id)
                      setNote({ ok: true, text: t('templates.deleted', { name: tpl.name }) })
                    }
              }
              onExport={() => download(templateFileName(text.name(tpl)), templateFile([{ ...tpl, name: text.name(tpl), tagline: text.tagline(tpl) }]))}
            />
          ))}
        </div>
      )}

      <section className="space-y-2 rounded-2xl border border-line p-3" aria-labelledby={`${nameId}-h`}>
        <h3 id={`${nameId}-h`} className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
          {t('templates.yours')}
        </h3>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            const created = saveCurrentAsTemplate(name || t('templates.namePlaceholder'))
            if (created) {
              setName('')
              setNote({ ok: true, text: t('templates.saved', { name: created.name }) })
            }
          }}
        >
          <label htmlFor={nameId} className="sr-only">
            {t('templates.name')}
          </label>
          <input
            id={nameId}
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('templates.namePlaceholder')}
            data-testid="template-name"
            className="h-9 min-w-0 flex-1 rounded-xl border border-line bg-raised px-3 text-sm outline-none focus:ring-2 focus:ring-sun/60"
          />
          <Button type="submit" size="sm" variant="primary" data-testid="template-save">
            <Save className="size-3.5" /> {t('templates.save')}
          </Button>
        </form>
        <div className="flex flex-wrap gap-1.5">
          <input
            ref={importRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            data-testid="template-import"
            onChange={(e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f) void onImport(f)
            }}
          />
          <Button size="sm" variant="ghost" onClick={() => importRef.current?.click()}>
            <FileUp className="size-3.5" /> {t('templates.import')}
          </Button>
          <Button size="sm" variant="ghost" disabled={!saved.length} data-testid="template-export-all" onClick={() => download('my-templates.octemplate.json', templateFile(saved))}>
            <Download className="size-3.5" /> {t('templates.exportAll')}
          </Button>
        </div>
      </section>
    </div>
  )
}

const TemplateCard = memo(function TemplateCard({
  tpl,
  name,
  tagline,
  active,
  live,
  onLive,
  onApply,
  onDelete,
  onExport,
}: {
  tpl: Template
  name: string
  tagline: string
  active: boolean
  live: boolean
  onLive: (on: boolean) => void
  onApply: () => void
  onDelete?: () => void
  onExport: () => void
}) {
  const t = useT()
  const look = tpl.look
  const style = getPreset(look.styleId)
  const brand = useMemo<Partial<BrandKit>>(
    () => ({
      fontFamily: look.brand.fontFamily,
      textColor: look.brand.textColor,
      activeColor: look.brand.activeColor,
      emphasisColor: look.brand.emphasisColor,
      positionY: Math.min(0.72, Math.max(0.38, look.brand.positionY - 0.05)),
      scale: 1.3 * look.brand.scale,
    }),
    [look.brand],
  )
  const overlays = useMemo<Overlays>(
    () => ({ ...DEFAULT_OVERLAYS, stickers: [], progress: look.progress, title: { ...look.title, text: name, duration: 0 } }),
    [look.progress, look.title, name],
  )
  const features = [
    look.zoom.enabled && { icon: ZoomIn, label: t('templates.f.zoom') },
    look.sfx.enabled && { icon: AudioLines, label: t('templates.f.sfx') },
    look.music.enabled && { icon: Music, label: t('templates.f.music') },
    look.brand.safeZone !== 'none' && { icon: Smartphone, label: t('templates.f.safe', { platform: platformLabel(t, look.brand.safeZone) }) },
  ].filter(Boolean) as { icon: typeof ZoomIn; label: string }[]
  return (
    <div className="relative">
      <button
        type="button"
        role="radio"
        aria-checked={active}
        aria-describedby={`tpl-d-${tpl.id}`}
        data-testid={`template-${tpl.id}`}
        onClick={onApply}
        onPointerEnter={() => onLive(true)}
        onPointerLeave={() => onLive(false)}
        onFocus={() => onLive(true)}
        onBlur={() => onLive(false)}
        className={cx(
          'group relative block w-full overflow-hidden rounded-2xl text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sun',
          active ? 'ring-2 ring-sun shadow-[0_10px_30px_-10px_rgba(250,204,21,0.6)]' : 'ring-1 ring-line hover:ring-fg/30',
        )}
      >
        <DemoCanvas
          style={style}
          text={tpl.sample}
          width={150}
          height={190}
          hue={tpl.hue}
          brand={brand}
          overlays={overlays}
          zoom={look.zoom.enabled ? look.zoom.intensity : 0}
          className="block h-auto w-full"
          paused={!live}
          label={t('templates.preview', { name })}
        />
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/70 to-transparent px-2.5 pb-2 pt-8">
          <div className="flex items-center gap-1 text-[13px] font-semibold text-white">
            <span className="truncate">{name}</span>
            {active && <Check className="size-3.5 shrink-0 text-sun" aria-hidden />}
          </div>
          <div id={`tpl-d-${tpl.id}`} className="line-clamp-2 text-[10px] leading-tight text-white/80">
            {tagline}
            <span className="sr-only">. {features.map((f) => f.label).join(', ')}</span>
          </div>
          <div className="mt-1 flex gap-1" aria-hidden>
            {features.map((f) => (
              <span key={f.label} title={f.label} className="grid size-5 place-items-center rounded-full bg-white/15 text-white">
                <f.icon className="size-3" />
              </span>
            ))}
          </div>
        </div>
      </button>
      <div className="absolute right-1.5 top-1.5 flex gap-1">
        <button
          type="button"
          aria-label={t('templates.export', { name })}
          title={t('templates.export', { name })}
          data-testid={`template-export-${tpl.id}`}
          onClick={onExport}
          className="grid size-7 place-items-center rounded-full bg-black/55 text-white backdrop-blur transition-colors hover:bg-black/75"
        >
          <Download className="size-3.5" />
        </button>
        {onDelete && (
          <button
            type="button"
            aria-label={t('templates.delete', { name })}
            title={t('templates.delete', { name })}
            data-testid={`template-delete-${tpl.id}`}
            onClick={onDelete}
            className="grid size-7 place-items-center rounded-full bg-black/55 text-white backdrop-blur transition-colors hover:bg-black/75"
          >
            <Trash2 className="size-3.5" />
          </button>
        )}
      </div>
    </div>
  )
})
