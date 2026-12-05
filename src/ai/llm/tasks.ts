/**
 * What the on-device LLM is asked to do, and how its answers are checked. Every task asks for
 * a small JSON object, validates every field, and returns `null` (or per-item nulls) when the
 * answer can't be trusted; callers then keep the rule-based result. The model is injected as a
 * `Generate` function so all of this is unit-testable without downloading anything.
 */
import { parseLlmTitle, toHashtag } from '../metadata'
import { clipRatingPrompt, parseRating } from '../clips'
import type { ChatMessage } from '../protocol'
import { extractJson } from './json'
import { dominantScript, isFaithfulRewrite } from './rules'

export type Generate = (messages: ChatMessage[], opts: { maxNewTokens: number }) => Promise<string>

/** Where a result came from (shown as a small badge in the UI). */
export type Source = 'llm' | 'rules'

const LANG_NAMES: Record<string, string> = {
  en: 'English',
  bn: 'Bengali',
  hi: 'Hindi',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  pt: 'Portuguese',
  it: 'Italian',
  ja: 'Japanese',
  zh: 'Chinese',
  ko: 'Korean',
  ar: 'Arabic',
  ru: 'Russian',
  tr: 'Turkish',
  id: 'Indonesian',
  ur: 'Urdu',
  ta: 'Tamil',
  te: 'Telugu',
  mr: 'Marathi',
}

export function languageName(lang?: string | null): string {
  return LANG_NAMES[(lang ?? 'en').slice(0, 2)] ?? 'the same language as the transcript'
}

/** Token budget: Qwen's tokenizer spends ~3x more tokens per word on Indic scripts. */
export function budget(tokens: number, lang?: string | null): number {
  const l = (lang ?? 'en').slice(0, 2)
  const factor = l === 'bn' || l === 'hi' || l === 'mr' || l === 'ta' || l === 'te' || l === 'ur' ? 3 : 1
  return Math.min(768, Math.round(tokens * factor))
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** One plain line, control characters stripped, at most `max` characters. */
export function cleanLine(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null
  // eslint-disable-next-line no-control-regex
  const s = v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!s || s.length > max) return null
  return s
}

/** Same writing system as the transcript (so a Bengali video doesn't get an English title). */
function sameScript(text: string, reference: string): boolean {
  const r = dominantScript(reference)
  return r === 'other' || dominantScript(text) === r
}

/* ───────────────────────── Clip rating (viral moment finder) ───────────────────────── */

export interface ClipRating {
  /** 0..10, or null when the model gave no usable rating for this clip. */
  score: number | null
  /** Short reason from the model (plain text), or null. */
  why: string | null
}

const CLIP_CHARS = 420

export function clipBatchPrompt(texts: readonly string[], lang?: string | null): ChatMessage[] {
  const list = texts.map((t, i) => `Clip ${i + 1}: "${t.replace(/\s+/g, ' ').slice(0, CLIP_CHARS)}"`).join('\n')
  return [
    {
      role: 'system',
      content:
        'You are an expert short-form video editor (TikTok, Reels, Shorts). Rate how likely each clip is to go viral on its own: a strong first line, one self-contained idea, and an emotional, surprising or useful payoff. Use the whole 0-10 range. ' +
        `Reply with JSON only, in this shape: {"ratings":[{"clip":1,"score":7,"why":"max 8 words, in ${languageName(lang)}"}]}`,
    },
    { role: 'user', content: `${list}\n\nJSON:` },
  ]
}

/** Validate a batch rating answer: one entry per clip, scores 0..10. */
export function parseClipBatch(raw: string, count: number): ClipRating[] | null {
  const json = extractJson(raw)
  const arr = isRecord(json) ? json.ratings : Array.isArray(json) ? json : null
  if (!Array.isArray(arr)) return null
  const out: ClipRating[] = Array.from({ length: count }, () => ({ score: null, why: null }))
  let any = false
  arr.forEach((item, k) => {
    if (!isRecord(item)) return
    const idx = typeof item.clip === 'number' && Number.isInteger(item.clip) ? item.clip - 1 : k
    if (idx < 0 || idx >= count || out[idx].score != null) return
    const s = typeof item.score === 'number' ? item.score : typeof item.score === 'string' ? Number(item.score) : NaN
    if (!Number.isFinite(s) || s < 0 || s > 10) return
    out[idx] = { score: Math.round(s * 10) / 10, why: cleanLine(item.why, 80) }
    any = true
  })
  // A model that gives every clip the same score is not ranking anything.
  const scores = out.map((r) => r.score).filter((s): s is number => s != null)
  if (scores.length >= 3 && scores.every((s) => s === scores[0])) return null
  return any ? out : null
}

/**
 * Rate clips in one batched call; clips the batch answer missed get a single-number prompt
 * each (cheap, 4 tokens). Returns one rating per clip (null = keep the heuristic score).
 */
export async function rateClips(gen: Generate, texts: readonly string[], lang?: string | null): Promise<ClipRating[]> {
  if (!texts.length) return []
  const batch = parseClipBatch(await gen(clipBatchPrompt(texts, lang), { maxNewTokens: budget(40 + texts.length * 28, lang) }), texts.length)
  const out = batch ?? texts.map(() => ({ score: null, why: null }))
  for (let i = 0; i < texts.length; i++) {
    if (out[i].score != null) continue
    out[i] = { score: parseRating(await gen(clipRatingPrompt({ text: texts[i] }), { maxNewTokens: 4 })), why: null }
  }
  return out
}

/* ───────────────────────── Hook titles + hashtags ───────────────────────── */

export interface LlmMeta {
  titles: string[]
  hashtags: string[]
}

export function metaPrompt(text: string, lang?: string | null): ChatMessage[] {
  const name = languageName(lang)
  return [
    {
      role: 'system',
      content:
        `You write scroll-stopping hook titles and hashtags for short vertical videos. Titles: 3 options in ${name}, each at most 8 words, curiosity-driven but honest, no emojis, no hashtags, no quotes. ` +
        'Hashtags: 5 specific topical tags (no generic ones like #fyp), CamelCase. ' +
        'Reply with JSON only: {"titles":["...","...","..."],"hashtags":["#...","#..."]}',
    },
    { role: 'user', content: `Transcript: "${text.replace(/\s+/g, ' ').slice(0, 900)}"\n\nJSON:` },
  ]
}

const GENERIC_TAGS = new Set(['#fyp', '#foryou', '#foryoupage', '#viral', '#shorts', '#reels', '#trending', '#tiktok'])

export function parseMeta(raw: string, transcript: string): LlmMeta | null {
  const json = extractJson(raw)
  if (!isRecord(json)) return null
  const titles: string[] = []
  if (Array.isArray(json.titles))
    for (const t of json.titles) {
      const line = cleanLine(t, 90)
      const title = line ? parseLlmTitle(line) : null
      if (title && sameScript(title, transcript) && !titles.some((x) => x.toLowerCase() === title.toLowerCase())) titles.push(title)
      if (titles.length >= 3) break
    }
  const hashtags: string[] = []
  if (Array.isArray(json.hashtags))
    for (const h of json.hashtags) {
      const line = cleanLine(h, 40)
      const body = line ? line.replace(/^#+/, '') : ''
      // Keep the model's CamelCase ("#MoneyTips"); multi-word answers ("money tips") are joined by toHashtag.
      const tag = /^[\p{L}\p{N}]{2,40}$/u.test(body) ? `#${body[0].toLocaleUpperCase()}${body.slice(1)}` : body ? toHashtag(body) : null
      if (tag && !GENERIC_TAGS.has(tag.toLowerCase()) && !hashtags.some((x) => x.toLowerCase() === tag.toLowerCase())) hashtags.push(tag)
      if (hashtags.length >= 6) break
    }
  if (!titles.length && !hashtags.length) return null
  return { titles, hashtags }
}

export async function writeMeta(gen: Generate, text: string, lang?: string | null): Promise<LlmMeta | null> {
  return parseMeta(await gen(metaPrompt(text, lang), { maxNewTokens: budget(120, lang) }), text)
}

/* ───────────────────────── Chapter titles ───────────────────────── */

export function chapterTitlesPrompt(texts: readonly string[], lang?: string | null): ChatMessage[] {
  const per = Math.max(160, Math.floor(2400 / Math.max(1, texts.length)))
  const list = texts.map((t, i) => `Chapter ${i + 1}: "${t.replace(/\s+/g, ' ').slice(0, per)}"`).join('\n')
  return [
    {
      role: 'system',
      content:
        `You name the chapters of a video for YouTube. For each chapter write a specific title of 2 to 6 words in ${languageName(lang)} that says what the chapter is about. No numbers, timestamps, quotes or emojis. ` +
        `Reply with JSON only: {"titles":["...", "..."]} with exactly ${texts.length} titles in order.`,
    },
    { role: 'user', content: `${list}\n\nJSON:` },
  ]
}

/** Validate a chapter title (2-8 words / <= 60 chars, same script as the chapter). */
export function validChapterTitle(v: unknown, chapterText: string): string | null {
  const line = cleanLine(v, 60)
  if (!line) return null
  const t = line.replace(/^(chapter\s*\d*\s*[:.)-]\s*)/i, '').replace(/^["'“”‘’*]+|["'“”‘’*.]+$/g, '').trim()
  if (!t || /https?:|transcript|^sure\b|^here\b/i.test(t)) return null
  const n = t.split(/\s+/).length
  if (n > 8 || t.length < 3) return null
  if (!sameScript(t, chapterText)) return null
  return t[0].toLocaleUpperCase() + t.slice(1)
}

export function parseChapterTitles(raw: string, texts: readonly string[]): (string | null)[] | null {
  const json = extractJson(raw)
  const arr = isRecord(json) ? json.titles : Array.isArray(json) ? json : null
  if (!Array.isArray(arr)) return null
  const out = texts.map((t, i) => validChapterTitle(arr[i], t))
  return out.some(Boolean) ? out : null
}

export async function titleChapters(gen: Generate, texts: readonly string[], lang?: string | null): Promise<(string | null)[]> {
  if (!texts.length) return []
  const parsed = parseChapterTitles(await gen(chapterTitlesPrompt(texts, lang), { maxNewTokens: budget(24 + texts.length * 16, lang) }), texts)
  return parsed ?? texts.map(() => null)
}

/* ───────────────────────── Fix this caption ───────────────────────── */

export function fixPrompt(text: string, lang?: string | null): ChatMessage[] {
  return [
    {
      role: 'system',
      content:
        `You proofread auto-generated captions in ${languageName(lang)}. Fix speech-recognition mistakes, spelling, grammar, capitalisation and punctuation, and drop filler words (um, uh). ` +
        'Keep the same language, the same meaning and as many of the original words as possible; never add new information, never translate, never answer the caption. ' +
        'Reply with JSON only: {"fixed":"..."}',
    },
    { role: 'user', content: `Caption: "${text.replace(/\s+/g, ' ').slice(0, 500)}"\n\nJSON:` },
  ]
}

export function parseFix(raw: string, original: string): string | null {
  const json = extractJson(raw)
  const fixed = cleanLine(isRecord(json) ? json.fixed : null, 700)
  if (!fixed) return null
  return isFaithfulRewrite(original, fixed) ? fixed : null
}

export async function fixCaption(gen: Generate, text: string, lang?: string | null): Promise<string | null> {
  const t = text.trim()
  if (!t) return null
  return parseFix(await gen(fixPrompt(t, lang), { maxNewTokens: budget(Math.min(256, 24 + Math.ceil(t.length / 2)), lang) }), t)
}
