import { useEffect, useRef, useState } from 'react'
import { Check, Clapperboard, Copy, Hash, Languages, Loader2, Play, Scissors, Sparkles, SquarePlus, Wand2, X } from 'lucide-react'
import {
  applySmartEmoji,
  applySmartEmphasis,
  clearBilingual,
  clipMetadata,
  detectClips,
  openClipAsProject,
  translateCaptions,
  trimToClip,
  type LlmOptions,
  type TranslateMode,
} from '../../ai/actions'
import type { Clip } from '../../ai/clips'
import { LLM_SIZE_MB } from '../../ai/models'
import { aiStore, setAi, syncAiProject, useAi } from '../../ai/store'
import { pickTranslationModel, TRANSLATION_TARGETS } from '../../ai/translate'
import { play, seek } from '../../app/player'
import type { EngineProgress } from '../../engine/types'
import { cx } from '../../lib/cx'
import { formatTime } from '../../lib/media'
import { useProject } from '../../state/store'
import { Button, SectionLabel, Segmented, Slider, Toggle } from '../ui'

type Job = { kind: 'clips' | 'translate' | 'meta'; progress: EngineProgress | null; abort: AbortController }

function stageLabel(p: EngineProgress | null): string {
  if (!p) return 'Working…'
  const pct = `${Math.round(p.progress * 100)}%`
  if (p.stage === 'download') return `Downloading model · ${pct}`
  if (p.stage === 'load') return 'Loading model…'
  if (p.stage === 'translate') return `Translating · ${pct}`
  if (p.stage === 'generate') return 'Thinking…'
  return `${p.stage} · ${pct}`
}

/** On-device AI tools: viral clip finder, caption translation, smart emphasis and emoji. */
export function AiPanel() {
  const projectId = useProject((p) => p.id)
  const hasWords = useProject((p) => p.words.length > 0)
  const duration = useProject((p) => p.media?.duration ?? 0)
  const language = useProject((p) => p.language ?? 'en')
  const bilingual = useProject((p) => (p.subtitles?.length ?? 0) > 0)
  const clips = useAi((s) => (s.projectId === projectId ? s.clips : null))
  const llm = useAi((s) => s.llm)
  const llmDevice = useAi((s) => s.llmDevice)
  const [job, setJob] = useState<Job | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [target, setTarget] = useState(language === 'en' ? 'es' : 'en')
  const [mode, setMode] = useState<TranslateMode>('bilingual')
  const [density, setDensity] = useState(0.12)
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    syncAiProject(projectId)
    return () => {
      alive.current = false
    }
  }, [projectId])

  const run = async <T,>(kind: Job['kind'], fn: (llmOpts: LlmOptions, signal: AbortSignal, onProgress: (p: EngineProgress) => void) => Promise<T>) => {
    const abort = new AbortController()
    const onProgress = (progress: EngineProgress) => alive.current && setJob((j) => (j ? { ...j, progress } : j))
    setError(null)
    setNote(null)
    setJob({ kind, progress: null, abort })
    try {
      return await fn({ enabled: llm, device: llmDevice, onProgress, signal: abort.signal }, abort.signal, onProgress)
    } catch (err) {
      if (alive.current && (err as Error).name !== 'AbortError') setError((err as Error).message)
      return undefined
    } finally {
      if (alive.current) setJob(null)
    }
  }

  const model = pickTranslationModel(language, target)
  const busy = job !== null

  return (
    <div className="space-y-6" data-testid="ai-panel">
      <div className="rounded-2xl border border-line bg-raised p-4">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Sparkles className="size-4 text-sun" /> On-device AI
        </div>
        <p className="mt-1 text-xs text-muted">Runs in this tab. Nothing is uploaded; models download only when you use a feature.</p>
        <div className="mt-3">
          <Toggle
            label="Use local LLM (Qwen2.5 0.5B)"
            hint={`Experimental: nudges clip scores and adds a title idea. One-time ~${LLM_SIZE_MB[llmDevice]} MB download${llmDevice === 'webgpu' ? ', best with WebGPU' : ''}.`}
            checked={llm}
            onChange={(v) => setAi({ llm: v })}
          />
        </div>
      </div>

      {!hasWords && <p className="text-sm text-muted">Generate or import captions first: every AI tool works from the transcript.</p>}

      {job && (
        <div className="flex items-center gap-3 rounded-xl border border-line px-3 py-2 text-xs" role="status" data-testid="ai-progress">
          <Loader2 className="size-4 animate-spin text-sun" />
          <span className="flex-1 text-muted">{stageLabel(job.progress)}</span>
          <button type="button" className="text-muted hover:text-fg" onClick={() => job.abort.abort()} aria-label="Cancel">
            <X className="size-4" />
          </button>
        </div>
      )}
      {error && <p className="rounded-lg bg-cut/10 px-3 py-2 text-xs text-cut">{error}</p>}
      {note && (
        <p className="rounded-lg bg-sun/10 px-3 py-2 text-xs" data-testid="ai-note">
          {note}
        </p>
      )}

      {/* ── AI Clips ── */}
      <section className="space-y-3">
        <SectionLabel>AI Clips</SectionLabel>
        <p className="text-xs text-muted">
          Finds the strongest 15–60 s moments: hook, complete thought, keywords, vocal energy and pace.
          {duration > 0 && duration < 90 && ' Works best on videos longer than a couple of minutes.'}
        </p>
        <Button
          variant="primary"
          disabled={!hasWords || busy}
          data-testid="ai-find-clips"
          onClick={async () => {
            const found = await run('clips', (l) => detectClips({ llm: l }))
            if (found) {
              setAi({ clips: found, metadata: {} })
              if (!found.length) setNote('No 15–60 s moment found. Clips need a longer transcript.')
            }
          }}
        >
          <Clapperboard className="size-4" /> {clips ? 'Find clips again' : 'Find viral clips'}
        </Button>
        {clips && clips.length > 0 && (
          <ol className="space-y-3">
            {clips.map((c, i) => (
              <ClipCard key={c.id} clip={c} index={i} busy={busy} run={run} />
            ))}
          </ol>
        )}
      </section>

      {/* ── Translate ── */}
      <section className="space-y-3">
        <SectionLabel>Translate captions</SectionLabel>
        <div className="flex items-center gap-2">
          <span className="font-mono text-xs uppercase text-muted">{language}</span>
          <span className="text-muted">→</span>
          <select
            aria-label="Target language"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-line bg-raised px-2 py-1.5 text-sm"
            data-testid="ai-target"
          >
            {TRANSLATION_TARGETS.filter((t) => t.code !== language).map((t) => (
              <option key={t.code} value={t.code}>
                {t.label}
              </option>
            ))}
          </select>
        </div>
        <Segmented
          label="Translation mode"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'bilingual', label: 'Dual-line', title: 'Keep the animated captions and add the translation underneath' },
            { value: 'replace', label: 'Replace', title: 'Swap the captions for the translation (undo restores them)' },
          ]}
        />
        <p className="text-xs text-faint">
          {model
            ? `${model.kind === 'opus' ? 'Opus-MT' : 'NLLB-200 (600M)'} · one-time ~${model.sizeMB} MB download, then works offline.`
            : 'No on-device model for this language pair.'}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={!hasWords || !model || busy}
            data-testid="ai-translate"
            onClick={() =>
              run('translate', async (_l, signal, onProgress) => {
                await translateCaptions(target, mode, onProgress, signal)
                if (alive.current) setNote(mode === 'replace' ? 'Captions translated. Undo (Ctrl+Z) brings the original back.' : 'Translation added as a second line.')
              })
            }
          >
            <Languages className="size-4" /> Translate
          </Button>
          {bilingual && (
            <Button variant="ghost" onClick={clearBilingual}>
              <X className="size-4" /> Remove second line
            </Button>
          )}
        </div>
      </section>

      {/* ── Emphasis & emoji ── */}
      <section className="space-y-3">
        <SectionLabel>Smart emphasis & emoji</SectionLabel>
        <Slider label="Emphasis density" value={density} min={0.04} max={0.25} step={0.01} onChange={setDensity} format={(v) => `${Math.round(v * 100)}%`} />
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={!hasWords || busy}
            data-testid="ai-emphasis"
            onClick={() => setNote(`Emphasised ${applySmartEmphasis(density)} key words.`)}
          >
            <Wand2 className="size-4" /> Auto-emphasis
          </Button>
          <Button disabled={!hasWords || busy} data-testid="ai-emoji" onClick={() => setNote(`Placed ${applySmartEmoji()} emoji, one per sentence at most.`)}>
            <Sparkles className="size-4" /> Smart emoji
          </Button>
        </div>
        <p className="text-xs text-faint">Uses meaning, sentence position and vocal stress. Fine-tune any word in the transcript.</p>
      </section>
    </div>
  )
}

type RunFn = <T>(kind: Job['kind'], fn: (l: LlmOptions, signal: AbortSignal, onProgress: (p: EngineProgress) => void) => Promise<T>) => Promise<T | undefined>

function ClipCard({ clip, index, busy, run }: { clip: Clip; index: number; busy: boolean; run: RunFn }) {
  const meta = useAi((s) => s.metadata[clip.id])
  const name = useProject((p) => p.name)
  const tone = clip.score >= 75 ? 'bg-emerald-500/15 text-emerald-500' : clip.score >= 55 ? 'bg-sun/20 text-sun' : 'bg-raised text-muted'
  return (
    <li className="rounded-2xl border border-line p-3" data-testid="ai-clip">
      <div className="flex items-start gap-3">
        <span className={cx('grid size-11 shrink-0 place-items-center rounded-xl font-display text-lg font-semibold tabular-nums', tone)} title="Virality score (0–100)">
          {clip.score}
        </span>
        <div className="min-w-0 flex-1">
          <div className="font-mono text-[11px] text-muted tabular-nums">
            #{index + 1} · {formatTime(clip.start)}–{formatTime(clip.end)} · {Math.round(clip.end - clip.start)}s
          </div>
          <p className="mt-0.5 line-clamp-2 text-sm font-medium">“{clip.hookText}”</p>
          <p className="mt-1 text-xs text-muted">{clip.reason}</p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            seek(clip.start)
            play()
          }}
        >
          <Play className="size-3.5" /> Preview
        </Button>
        <Button size="sm" variant="ghost" onClick={() => trimToClip(clip)} title="Cut everything outside this clip (undoable)">
          <Scissors className="size-3.5" /> Trim here
        </Button>
        <Button size="sm" variant="ghost" onClick={() => void openClipAsProject(clip, `${name} · clip ${index + 1}`)} title="Open as a new project">
          <SquarePlus className="size-3.5" /> New project
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={async () => {
            const m = await run('meta', (l) => clipMetadata(clip, l))
            if (m) setAi({ metadata: { ...aiStore.get().metadata, [clip.id]: m } })
          }}
        >
          <Hash className="size-3.5" /> Title & tags
        </Button>
      </div>
      {meta && (
        <div className="mt-3 space-y-2 border-t border-line pt-3 text-xs">
          {meta.titles.map((t) => (
            <CopyRow key={t} text={t} />
          ))}
          {meta.hashtags.length > 0 && <CopyRow text={meta.hashtags.join(' ')} mono />}
          {meta.description && <CopyRow text={meta.description} muted />}
        </div>
      )}
    </li>
  )
}

function CopyRow({ text, mono, muted }: { text: string; mono?: boolean; muted?: boolean }) {
  const [done, setDone] = useState(false)
  return (
    <div className="flex items-start gap-2">
      <p className={cx('flex-1', mono && 'font-mono', muted ? 'text-muted' : 'text-fg')}>{text}</p>
      <button
        type="button"
        aria-label="Copy"
        className="shrink-0 text-muted hover:text-fg"
        onClick={() => {
          void navigator.clipboard?.writeText(text).then(() => {
            setDone(true)
            setTimeout(() => setDone(false), 1200)
          })
        }}
      >
        {done ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      </button>
    </div>
  )
}
