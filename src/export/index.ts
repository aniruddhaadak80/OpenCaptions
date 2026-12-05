import { remapTranscript, toASS, toJSON, toSRT, toVTT, type CaptionPage, type Transcript } from '../engine'
import { getPreset } from '../captions/presets'
import { emojiEnabled, hasOverlays, resolveOverlays } from '../captions/overlays'
import { FALLBACK_FAMILIES, fontString } from '../render/font-stack'
import { outputSize } from '../render/frame'
import type { Project } from '../state/project'
import { captionWords, keptRanges, removedRanges } from '../timeline/edit'
import { buildEditedPages } from '../textedit/pages'
import { collectFontSpecs } from './fonts'
import { ensureCaptionScripts } from '../captions/script-fonts'
import { runPipeline, type PipelineJob, type PipelineResult } from './pipeline'
import { clampQuality, GIF_FPS, gifShortSide, videoBitrate, type ExportOptions } from './presets'
import type { ExportWorkerRequest, ExportWorkerResponse } from './protocol'
import { spliceAudio, type RenderPlan } from './render-plan'
import { decodeAudioFull } from './sources'
import { abortError, EXTENSION, MIME, type EncoderId, type ExportFormat, type ExportProgressFn } from './types'
import { pickVideoCodec } from './webcodecs'
import { deviceBudget, planExportMemory, type ExportPlanDecision } from './memory'
import { buildFxPlan, fxOf } from '../ai/fx'
import { isSpaced } from '../ai/translate'
import { withSfx } from '../sfx/apply'
import { denoisedSource, finishMix, mediaKey } from '../audio/apply'
import { audioOf } from '../audio/settings'
import { keptDuration } from '../engine/cutlist'
import { applyScript, applyScriptToCues, scriptSettingsOf } from '../translit'
import { getDict } from '../translit/dictionary'
import { applyCensorAudio, audioEffect, censoredIds, censorOf, censorRanges, maskCaptionWords } from '../censor'
import { resolveBroll, type Broll } from '../broll/types'
import { assetBlobsFor } from '../broll/assets'
import { withDub } from '../dub/apply'
import { applyWordFixes } from '../wordfix/splice'
import { wordFixesOf } from '../wordfix/types'
import { AI_DUB_LABEL } from '../dub/settings'
import { beatPlanFor, withBeatBroll, withBeatFx } from '../beat/apply'
import { beatOf } from '../beat/settings'
import { buildMulticamPlan, buildSpeakerCaptionPlan, speakerFontFamilies } from '../speakers/plan'
import { speakerColor, speakerNames, speakersOf } from '../speakers/types'
import { collectLottie, neededKeys } from '../stickers/sources'

export type { ExportProgress, ExportProgressFn, ExportFormat, EncoderId } from './types'
export { formatBytesShort, type ExportPlanDecision, type ExportWarning } from './memory'
export { DEFAULT_EXPORT, DEFAULT_QUALITY, EXPORT_PRESETS, applyPreset, type ExportOptions, type ExportPreset, type ExportPresetId } from './presets'

/**
 * Caption words of the edit in the chosen script (native or Roman), with censored words
 * masked when the censor asks for asterisks.
 */
export function censoredCaptionWords(p: Pick<Project, 'words' | 'censor'> & Partial<Pick<Project, 'captionScript' | 'language'>>, removed: Parameters<typeof captionWords>[1]) {
  const cs = censorOf(p)
  const shown = applyScript(captionWords(p.words, removed), { settings: scriptSettingsOf(p), userDict: getDict(), language: p.language })
  return maskCaptionWords(shown, censoredIds(p.words, cs), cs.mode)
}

/** Bilingual second line in the chosen script. */
export function scriptedSubtitles(p: Pick<Project, 'subtitles'> & Partial<Pick<Project, 'captionScript' | 'language'>>) {
  return applyScriptToCues(p.subtitles, { settings: scriptSettingsOf(p), userDict: getDict(), language: p.language })
}

/** B-roll clips that have media (placeholders are editor-only and never exported). */
export function planBroll(p: Pick<Project, 'broll'>): Broll | undefined {
  const b = resolveBroll(p.broll)
  const clips = b.clips.filter((c) => c.assetId && b.assets.some((a) => a.id === c.assetId))
  if (!clips.length) return undefined
  const used = new Set(clips.map((c) => c.assetId))
  return { assets: b.assets.filter((a) => used.has(a.id)), clips }
}

/** Overlays for the render, without the imported Lottie JSON (that travels in `plan.lottie`). */
function planOverlays(p: Pick<Project, 'overlays'>): RenderPlan['overlays'] {
  if (!hasOverlays(p.overlays)) return undefined
  const o = resolveOverlays(p.overlays)
  return { ...o, lottie: o.lottie.map((a) => ({ ...a, json: '' })) }
}

/** Lottie JSON for every animation the plan draws (bundled emoji are fetched once and cached). */
export async function planLottie(p: Pick<Project, 'overlays' | 'meta'>, plan: RenderPlan): Promise<Record<string, string> | undefined> {
  const keys = neededKeys({ overlays: plan.overlays, pages: plan.pages, meta: plan.meta, styleEmoji: plan.style.emoji, animatedEmoji: !!plan.animatedEmoji, captions: plan.captions })
  if (!keys.size) return undefined
  return collectLottie(keys, resolveOverlays(p.overlays), import.meta.env.BASE_URL)
}

/** Derived edit data for a project (shared by preview and export). */
export function deriveEdit(p: Project) {
  const duration = p.media?.duration ?? 0
  const removed = removedRanges(p.words, p.autoCuts)
  const kept = keptRanges(removed, duration)
  const preset = getPreset(p.styleId)
  const emoji = emojiEnabled(p.overlays, preset.emoji)
  const style = emoji === preset.emoji ? preset : { ...preset, emoji }
  const words = censoredCaptionWords(p, removed)
  const pages = buildEditedPages(words, style, p.language ?? undefined)
  const beat = beatOf(p)
  const plannedKept = kept.length ? kept : [{ start: 0, end: duration }]
  const beats = beatPlanFor(p, plannedKept, keptDuration(plannedKept))
  const fx = withBeatFx(
    buildFxPlan({ fx: fxOf(p), words, meta: p.meta, styleEmphasis: style.emphasis, spaced: isSpaced(p.language) }),
    beats,
    beat,
    plannedKept,
  )
  const speakers = buildSpeakerCaptionPlan(p, words)
  const multicam = buildMulticamPlan(p, words, duration)
  return { removed, kept, style, pages, fx, beats, beat, speakers, multicam }
}

export function buildPlan(p: Project, opts: ExportOptions): RenderPlan {
  if (!p.media) throw new Error('No video loaded')
  const { kept, style, pages, fx, beats, beat, speakers, multicam } = deriveEdit(p)
  const format = opts.format ?? 'mp4'
  const aspect = opts.aspect ?? p.reframe.aspect
  const short = format === 'gif' ? gifShortSide(opts.quality) : opts.resolution
  const { width, height } = outputSize(aspect, p.media.width, p.media.height, short)
  return {
    width,
    height,
    fps: format === 'gif' ? GIF_FPS : opts.fps,
    kept: kept.length ? kept : [{ start: 0, end: p.media.duration }],
    pages,
    style,
    brand: p.brand,
    meta: p.meta,
    reframe: { ...p.reframe, aspect },
    language: p.language ?? undefined,
    captions: format === 'webm-overlay' ? true : opts.captions,
    transparent: format === 'webm-overlay',
    subtitles: scriptedSubtitles(p),
    overlays: planOverlays(p),
    animatedEmoji: resolveOverlays(p.overlays).animatedEmoji,
    fx: format === 'webm-overlay' ? undefined : fx,
    broll: format === 'webm-overlay' ? undefined : withBeatBroll(planBroll(p), beats, beat, kept.length ? kept : [{ start: 0, end: p.media.duration }]),
    beats: beats?.captions,
    speakers,
    multicam: format === 'webm-overlay' ? undefined : multicam,
  }
}

/** Whether this browser can stream an export to disk (OPFS writable files). */
function canStreamToDisk(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.storage?.getDirectory && typeof FileSystemFileHandle !== 'undefined' && 'createWritable' in FileSystemFileHandle.prototype
}

/** Memory plan for exporting `p` with these options (also used by the dialog to warn first). */
export function exportMemoryPlan(p: Project, plan: RenderPlan, format: ExportFormat, quality?: number): ExportPlanDecision {
  const media = p.media
  const durationSec = keptDuration(plan.kept)
  return planExportMemory(
    {
      width: plan.width,
      height: plan.height,
      fps: plan.fps,
      durationSec,
      sourceDurationSec: media?.duration ?? durationSec,
      sourceWidth: media?.width ?? plan.width,
      sourceHeight: media?.height ?? plan.height,
      quality,
      audioChannels: format === 'mp4' ? 2 : 0,
    },
    deviceBudget(),
    { canStream: format !== 'gif' && canStreamToDisk() },
  )
}

/** Which encoder `auto` will use in this browser. */
export async function detectEncoder(width = 1080, height = 1920, fps = 30, format: ExportFormat = 'mp4'): Promise<EncoderId> {
  if (format === 'gif') return 'webcodecs'
  const overlay = format === 'webm-overlay'
  const ok = await pickVideoCodec(width, height, fps, { container: overlay ? 'webm' : 'mp4', alpha: overlay, bitrate: videoBitrate(width, height, fps) })
  return ok ? 'webcodecs' : 'ffmpeg'
}

export interface ExportResult {
  blob: Blob
  encoder: EncoderId
  format: ExportFormat
  mime: string
  /** File extension without the dot. */
  extension: string
  /** Codec summary, e.g. "avc + opus". */
  codecs: string
  /** How source frames were read. */
  decoder: PipelineResult['decoder']
  /** Rendered in the export worker (true) or on the main thread. */
  worker: boolean
  stats: PipelineResult['stats']
  /** The audio carries an AI dub (the frames carry the "AI dubbed" label). */
  dubbed: boolean
}

function workerSupported(): boolean {
  return typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined'
}

class WorkerExportError extends Error {
  constructor(
    message: string,
    readonly setup: boolean,
    name = 'Error',
  ) {
    super(message)
    this.name = name
  }
}

function runInWorker(req: ExportWorkerRequest, onProgress: ExportProgressFn, signal?: AbortSignal): Promise<PipelineResult> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./export.worker.ts', import.meta.url), { type: 'module', name: 'opencaptions-export' })
    const finish = () => {
      signal?.removeEventListener('abort', onAbort)
      worker.terminate()
    }
    const onAbort = () => {
      finish()
      reject(abortError())
    }
    if (signal?.aborted) return onAbort()
    signal?.addEventListener('abort', onAbort)
    worker.onmessage = (e: MessageEvent<ExportWorkerResponse>) => {
      const msg = e.data
      if (msg.type === 'progress') onProgress(msg.progress)
      else if (msg.type === 'done') {
        finish()
        resolve(msg.result)
      } else {
        finish()
        reject(new WorkerExportError(msg.message, msg.setup, msg.name))
      }
    }
    worker.onerror = (e) => {
      e.preventDefault()
      finish()
      reject(new WorkerExportError(e.message || 'Export worker failed to start', true))
    }
    worker.postMessage(req)
  })
}

/** Every caption character an export renders: captions, the translated line and the title card. */
function captionText(plan: RenderPlan): string {
  const parts = plan.pages.map((pg) => pg.text)
  for (const s of plan.subtitles ?? []) parts.push(s.text)
  const title = plan.overlays?.title
  if (title?.text) parts.push(title.text)
  return parts.join(' ')
}

export async function exportVideo(p: Project, media: Blob, opts: ExportOptions, onProgress: ExportProgressFn, signal?: AbortSignal): Promise<ExportResult> {
  onProgress({ phase: 'prepare', progress: 0 })
  const format = opts.format ?? 'mp4'
  const quality = clampQuality(opts.quality)
  const plan = buildPlan(p, opts)
  plan.lottie = await planLottie(p, plan)

  let encoder: EncoderId = opts.engine === 'ffmpeg' ? 'ffmpeg' : 'webcodecs'
  if (format === 'gif') encoder = 'webcodecs'
  else if (opts.engine === 'auto') encoder = await detectEncoder(plan.width, plan.height, plan.fps, format)

  // Memory plan: long exports stream the file to disk and may mix the audio to mono (./memory).
  const memory = exportMemoryPlan(p, plan, format, quality)
  // ffmpeg.wasm keeps every frame and the output in its in-memory file system (and wasm32 caps it
  // at 4 GB): a long export uses the browser's (hardware) WebCodecs encoder whenever it has one.
  if (encoder === 'ffmpeg' && (memory.stream || memory.warnings.includes('memory'))) {
    if ((await detectEncoder(plan.width, plan.height, plan.fps, format)) === 'webcodecs') encoder = 'webcodecs'
  }

  let audio: PipelineJob['audio'] = null
  if (format === 'mp4') {
    onProgress({ phase: 'audio', progress: 0 })
    const full = await decodeAudioFull(media, 48000, { channels: memory.monoAudio ? 1 : undefined, signal })
    if (full && full.channels.length) {
      // Voice chain on the source timeline: noise removal first (shared with the preview's cached
      // pass), then the censor bleep / mute on the cleaned voice (so RNNoise never eats the bleep),
      // then splice the edit. SFX, the ducked music bed and loudness normalisation follow below.
      const src = await denoisedSource(full, audioOf(p), mediaKey(media), (x) => onProgress({ phase: 'audio', progress: x * 0.9 }), signal)
      const cs = censorOf(p)
      // AI word fixes (re-voiced or bleeped words) are crossfaded into the cleaned voice first.
      const fixed = applyWordFixes(src.channels, src.sampleRate, wordFixesOf(p))
      const censored = applyCensorAudio(fixed, src.sampleRate, censorRanges(p.words, censoredIds(p.words, cs), cs.mode), audioEffect(cs.mode))
      audio = { channels: spliceAudio(censored, src.sampleRate, plan.kept), sampleRate: src.sampleRate }
    }
    // AI dub over the ducked original (edited timeline), before SFX and the music bed.
    const dub = await withDub(audio, p, plan.kept, keptDuration(plan.kept))
    audio = dub.audio
    if (dub.dubbed) plan.aiLabel = AI_DUB_LABEL
    audio = await withSfx(audio, p, plan)
    audio = await finishMix(audio, p, plan.kept, keptDuration(plan.kept))
    onProgress({ phase: 'audio', progress: 1 })
  }
  if (signal?.aborted) throw abortError()

  const assetIds = [...(plan.broll?.assets.map((a) => a.id) ?? []), ...(plan.multicam?.camB ? [plan.multicam.camB.assetId] : [])]
  const assets = assetIds.length ? assetBlobsFor(assetIds) : undefined
  const job: PipelineJob = { plan, format, quality, encoder, allowHardware: true, audio, assets, stream: (opts.stream ?? memory.stream) && canStreamToDisk() }
  let result: PipelineResult | null = null
  let inWorker = false

  // ffmpeg.wasm spawns its own worker, so its frame loop stays on the main thread.
  if (encoder === 'webcodecs' && opts.worker !== false && workerSupported()) {
    let fonts: ReturnType<typeof collectFontSpecs> = []
    if (plan.captions) {
      // Tamil, Arabic, Japanese… captions: register their Noto face first so the worker gets it.
      const text = captionText(plan)
      await ensureCaptionScripts(text)
      // Always include Latin so numbers and punctuation in any script still have a face.
      fonts = collectFontSpecs([plan.brand.fontFamily ?? plan.style.font.family, ...speakerFontFamilies(plan.speakers), ...FALLBACK_FAMILIES], `${text}0123456789 .,!?'"-`)
    }
    try {
      result = await runInWorker({ job, media, fonts }, onProgress, signal)
      inWorker = true
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e
      // One retry on the main thread; after a mid-render failure also rule out the hardware encoder.
      console.warn('[export] worker export failed, retrying on the main thread:', (e as Error).message)
      if (!(e instanceof WorkerExportError && e.setup)) job.allowHardware = false
    }
  }
  if (!result) {
    if (plan.captions && typeof document !== 'undefined' && document.fonts) {
      await ensureCaptionScripts(captionText(plan))
      const family = plan.brand.fontFamily ?? plan.style.font.family
      await document.fonts.load(fontString(family, plan.style.font.weight, 48, plan.style.font.italic)).catch(() => undefined)
      for (const look of Object.values(plan.speakers?.looks ?? {}))
        if (look.style) await document.fonts.load(fontString(plan.brand.fontFamily ?? look.style.font.family, look.style.font.weight, 48, look.style.font.italic)).catch(() => undefined)
    }
    result = await runPipeline(job, media, onProgress, signal)
  }
  return {
    blob: result.output instanceof Blob ? result.output.slice(0, result.output.size, MIME[format]) : new Blob([result.output], { type: MIME[format] }),
    encoder,
    format,
    mime: MIME[format],
    extension: EXTENSION[format],
    codecs: result.codecs,
    decoder: result.decoder,
    worker: inWorker,
    stats: result.stats,
    dubbed: !!plan.aiLabel,
  }
}

// ── subtitle files ─────────────────────────────────────────────────────

/** Transcript of the edit (cut words removed, times shifted to the edited timeline). */
export function editedTranscript(p: Project): { transcript: Transcript; pages: CaptionPage[] } {
  const { kept, removed, style } = deriveEdit(p)
  const duration = p.media?.duration ?? Math.max(0, ...p.words.map((w) => w.end))
  const base: Transcript = {
    language: p.language ?? 'en',
    words: censoredCaptionWords(p, removed).map(({ id, text, start, end, confidence, isFiller, brk, speaker }) => ({ id, text, start, end, confidence, isFiller, ...(brk ? { brk } : {}), ...(speaker ? { speaker } : {}) })),
    durationSec: duration,
  }
  const transcript = kept.length ? remapTranscript(base, kept) : base
  return { transcript, pages: buildEditedPages(transcript.words, style, transcript.language) }
}

export type SubtitleFormat = 'srt' | 'vtt' | 'ass' | 'json'

export function exportSubtitles(p: Project, format: SubtitleFormat): { text: string; mime: string } {
  const { transcript, pages } = editedTranscript(p)
  const style = getPreset(p.styleId)
  // Speaker names (and colours) travel with every subtitle format once speakers are labelled.
  const names = speakerNames(transcript.words)
  const sp = speakersOf(p)
  const named = names.length > 0
  const colorOf = (n: string) => (sp.colorCaptions && names.length > 1 ? speakerColor(sp, names, n) : undefined)
  switch (format) {
    case 'srt':
      return { text: toSRT(pages, undefined, { speakers: named }), mime: 'application/x-subrip' }
    case 'vtt':
      return { text: toVTT(pages, { wordTimestamps: true, speakers: named }), mime: 'text/vtt' }
    case 'json':
      return { text: toJSON(transcript, pages, 2, names.map((name) => ({ name, ...(colorOf(name) ? { color: colorOf(name) } : {}) }))), mime: 'application/json' }
    case 'ass': {
      const size = p.media ? outputSize(p.reframe.aspect, p.media.width, p.media.height, 1080) : { width: 1080, height: 1920 }
      const fontSize = Math.round(style.font.size * Math.min(size.width, size.height) * p.brand.scale)
      return {
        text: toASS(pages, {
          playResX: size.width,
          playResY: size.height,
          fontName: (p.brand.fontFamily ?? style.font.family).replace(/ Variable$/, ''),
          fontSize,
          highlightColor: toHex(p.brand.activeColor ?? style.colors.active),
          baseColor: toHex(p.brand.textColor ?? style.colors.text),
          outlineColor: toHex(style.colors.stroke ?? '#000000'),
          outline: Math.round((style.colors.strokeWidth ?? 0.05) * fontSize),
          uppercase: style.font.uppercase,
          marginV: Math.round((1 - p.brand.positionY) * size.height),
          karaoke: style.animation.word === 'sweep' ? 'kf' : 'k',
          title: p.name,
          speakers: named
            ? names.map((name) => {
                const c = colorOf(name)
                return { name, ...(c ? (sp.colorTarget === 'active' ? { highlightColor: c } : { baseColor: c }) : {}) }
              })
            : undefined,
        }),
        mime: 'text/x-ssa',
      }
    }
  }
}

/** Best-effort conversion of CSS colours used by presets to #RRGGBB. */
function toHex(c: string): string {
  if (/^#[0-9a-f]{6}$/i.test(c)) return c
  const m = c.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i)
  if (m) return `#${[m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, '0')).join('')}`
  return '#FFFFFF'
}
