import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createProject, type Project } from '../../state/project'
import { getProject, loadProject, setUi, undo } from '../../state/store'
import type { EditorWord } from '../../timeline/edit'
import type { ChatMessage } from '../protocol'

// The worker client is replaced by a scripted fake: nothing here downloads or runs a model.
const fake = vi.hoisted(() => ({
  replies: [] as (string | Error)[],
  calls: [] as { messages: ChatMessage[]; opts: Record<string, unknown> }[],
  loads: [] as unknown[],
}))
vi.mock('../client', () => ({
  generateText: vi.fn(async (messages: ChatMessage[], opts: Record<string, unknown>) => {
    fake.calls.push({ messages, opts })
    const r = fake.replies.shift() ?? ''
    if (r instanceof Error) throw r
    return r
  }),
  loadLlm: vi.fn(async (t: unknown) => {
    fake.loads.push(t)
    return { device: 'webgpu' }
  }),
  disposeAi: vi.fn(),
  setDefaultLlmTarget: vi.fn(),
  translateTexts: vi.fn(async (_m: unknown, texts: string[]) => texts),
  aiWorkerAlive: vi.fn(() => false),
}))

import { probeCapability } from '../llm/capability'
import { extractJson, repairJson, sliceJson } from '../llm/json'
import { dominantScript, isFaithfulRewrite, lcsLength, ruleFixCaption, tokenSimilarity } from '../llm/rules'
import { lcsPairs, rewriteWords } from '../llm/rewrite'
import {
  budget,
  cleanLine,
  fixCaption,
  languageName,
  parseChapterTitles,
  parseClipBatch,
  parseFix,
  parseMeta,
  rateClips,
  titleChapters,
  validChapterTitle,
  writeMeta,
  type Generate,
} from '../llm/tasks'
import { LLM_TIERS, NO_GPU, isDtype, isTier, onnxFile, planFor, recommendedTier, resolvePlan, tierBlock, type LlmCapability } from '../llm/tiers'
import { isAiRequest, isChatMessages, MAX_NEW_TOKENS } from '../protocol-guard'
import { downloadModel, llmStore, readyGenerate, withFallback } from '../llm/engine'
import { applyFix, captionTarget, proposeFix } from '../llm/actions'
import { generateChapters } from '../../publish/actions'
import { clipMetadata, detectClips } from '../actions'
import { aiStore } from '../store'
import { script } from './helpers'

const GPU_F16: LlmCapability = { webgpu: true, f16: true, maxBufferSize: 4 * 1024 ** 3, deviceMemoryGB: 8 }
const GPU_NO_F16: LlmCapability = { ...GPU_F16, f16: false }

/** A fake model: answers with the given replies in order (then empty strings). */
function model(...replies: (string | Error)[]): Generate & { prompts: ChatMessage[][] } {
  const prompts: ChatMessage[][] = []
  const g = (async (messages: ChatMessage[]) => {
    prompts.push(messages)
    const r = replies.shift() ?? ''
    if (r instanceof Error) throw r
    return r
  }) as unknown as Generate & { prompts: ChatMessage[][] }
  g.prompts = prompts
  return g
}

const w = (id: string, text: string, start: number, end: number, extra: Partial<EditorWord> = {}): EditorWord => ({ id, text, start, end, ...extra })

/* ───────────────────────── tiers / plans ───────────────────────── */

describe('LLM tiers and plans', () => {
  it('uses Apache-2.0 Qwen2.5 ONNX models only', () => {
    for (const t of Object.values(LLM_TIERS)) {
      expect(t.license).toBe('Apache-2.0')
      expect(t.id).toMatch(/^onnx-community\/Qwen2\.5-(0\.5|1\.5)B-Instruct$/)
    }
    expect(LLM_TIERS.large.devices).toEqual(['webgpu'])
  })

  it('plans q4f16 on WebGPU with f16, q8 on CPU, and CPU for 0.5B without shader-f16', () => {
    expect(planFor('small', GPU_F16)).toEqual({ tier: 'small', device: 'webgpu', dtype: 'q4f16', sizeMB: 495 })
    expect(planFor('small', NO_GPU)).toEqual({ tier: 'small', device: 'wasm', dtype: 'q8', sizeMB: 524 })
    expect(planFor('small', GPU_NO_F16)).toMatchObject({ device: 'wasm', dtype: 'q8' })
    expect(planFor('large', GPU_F16)).toEqual({ tier: 'large', device: 'webgpu', dtype: 'q4f16', sizeMB: 1233 })
  })

  it('blocks the 1.5B tier without WebGPU, f16 or enough memory', () => {
    expect(tierBlock('small', NO_GPU)).toBeNull()
    expect(tierBlock('large', NO_GPU)).toBe('needsWebgpu')
    expect(tierBlock('large', GPU_NO_F16)).toBe('needsF16')
    expect(tierBlock('large', { ...GPU_F16, maxBufferSize: 256 * 1024 ** 2 })).toBe('lowMemory')
    expect(tierBlock('large', { ...GPU_F16, deviceMemoryGB: 2 })).toBe('lowMemory')
    expect(tierBlock('large', { ...GPU_F16, maxBufferSize: 0, deviceMemoryGB: null })).toBeNull()
    expect(planFor('large', NO_GPU)).toBeNull()
  })

  it('auto picks the best runnable tier and falls back large -> small', () => {
    expect(recommendedTier(GPU_F16)).toBe('large')
    expect(recommendedTier(NO_GPU)).toBe('small')
    expect(resolvePlan('auto', GPU_F16).tier).toBe('large')
    expect(resolvePlan('large', NO_GPU)).toMatchObject({ tier: 'small', device: 'wasm' })
    expect(resolvePlan('small', GPU_F16)).toMatchObject({ tier: 'small', device: 'webgpu' })
  })

  it('names ONNX files and validates tier / dtype values', () => {
    expect(onnxFile('q8')).toBe('onnx/model_quantized.onnx')
    expect(onnxFile('q4f16')).toBe('onnx/model_q4f16.onnx')
    expect(isTier('large')).toBe(true)
    expect(isTier('huge')).toBe(false)
    expect(isDtype('q4')).toBe(true)
    expect(isDtype('fp32')).toBe(false)
  })
})

/* ───────────────────────── capability ───────────────────────── */

describe('probeCapability', () => {
  it('reports no GPU without navigator.gpu, keeping deviceMemory', async () => {
    expect(await probeCapability(undefined)).toEqual(NO_GPU)
    expect(await probeCapability({ deviceMemory: 4 })).toEqual({ ...NO_GPU, deviceMemoryGB: 4 })
  })

  it('reads shader-f16 and maxBufferSize from the adapter', async () => {
    const gpu = { requestAdapter: async () => ({ features: new Set(['shader-f16']), limits: { maxBufferSize: 2 ** 31 } }) }
    expect(await probeCapability({ gpu, deviceMemory: 8 })).toEqual({ webgpu: true, f16: true, maxBufferSize: 2 ** 31, deviceMemoryGB: 8 })
  })

  it('treats a null adapter or a throwing probe as no GPU', async () => {
    expect((await probeCapability({ gpu: { requestAdapter: async () => null } })).webgpu).toBe(false)
    expect((await probeCapability({ gpu: { requestAdapter: async () => Promise.reject(new Error('x')) } })).webgpu).toBe(false)
    expect((await probeCapability({ gpu: {} })).webgpu).toBe(false)
  })
})

/* ───────────────────────── JSON repair ───────────────────────── */

describe('LLM JSON extraction', () => {
  it('cuts the first JSON value out of chatty output and code fences', () => {
    expect(extractJson('Sure! Here you go:\n```json\n{"a": 1}\n```\nHope it helps')).toEqual({ a: 1 })
    expect(extractJson('[1, 2, 3] and {"b": 2}')).toEqual([1, 2, 3])
    expect(sliceJson('x {"a": "}"} y')).toBe('{"a": "}"}')
  })

  it('repairs curly quotes, single-quoted / bare keys and trailing commas', () => {
    expect(extractJson('{“titles”: [“One”, “Two”,],}')).toEqual({ titles: ['One', 'Two'] })
    expect(extractJson("{'score': 7}")).toEqual({ score: 7 })
    expect(extractJson('{score: 7, why: "ok"}')).toEqual({ score: 7, why: 'ok' })
    expect(repairJson('[1,2,]')).toBe('[1,2]')
  })

  it('closes output truncated by the token limit, dropping the partial item', () => {
    expect(extractJson('{"titles": ["One", "Two", "Thr')).toEqual({ titles: ['One', 'Two'] })
    // A half-written object keeps its complete fields; the task validators then drop it.
    expect(extractJson('{"ratings":[{"clip":1,"score":7},{"clip":2,"sco')).toEqual({ ratings: [{ clip: 1, score: 7 }, { clip: 2 }] })
    expect(parseClipBatch('{"ratings":[{"clip":1,"score":7},{"clip":2,"sco', 2)).toEqual([
      { score: 7, why: null },
      { score: null, why: null },
    ])
  })

  it('returns null for text without JSON or with mismatched brackets', () => {
    expect(extractJson('no json here')).toBeNull()
    expect(extractJson('')).toBeNull()
    expect(extractJson('{"a": [1, 2}')).toBeNull()
    expect(extractJson(42 as unknown as string)).toBeNull()
  })
})

/* ───────────────────────── rule fixer + faithfulness ───────────────────────── */

describe('ruleFixCaption', () => {
  it('drops fillers and stutters, fixes contractions and "i", punctuation and casing', () => {
    expect(ruleFixCaption('um so i think the the dont know')).toBe("So I think the don't know.")
    expect(ruleFixCaption('hello ,world  !! this is great')).toBe('Hello, world! This is great.')
    expect(ruleFixCaption('its fine. uh we go')).toBe('Its fine. We go.')
  })

  it('keeps a sentence end carried by a filler', () => {
    expect(ruleFixCaption('we are done um.')).toBe('We are done.')
  })

  it('handles Bengali and Hindi: danda spacing, fillers, no Latin full stop', () => {
    expect(ruleFixCaption('আমি ভাত খাই।তুমি', { lang: 'bn' })).toBe('আমি ভাত খাই। তুমি।')
    expect(ruleFixCaption('उम यह अच्छा है', { lang: 'hi' })).toBe('यह अच्छा है।')
  })

  it('is idempotent and leaves empty input empty', () => {
    const once = ruleFixCaption('um i cant believe it')
    expect(ruleFixCaption(once)).toBe(once)
    expect(ruleFixCaption('   ')).toBe('')
  })
})

describe('faithfulness guards', () => {
  it('detects the dominant script', () => {
    expect(dominantScript('Hello world')).toBe('latin')
    expect(dominantScript('আমি ভাত খাই')).toBe('bengali')
    expect(dominantScript('यह अच्छा है')).toBe('devanagari')
    expect(dominantScript('123 !!')).toBe('other')
  })

  it('measures token overlap with LCS', () => {
    expect(lcsLength(['a', 'b', 'c'], ['a', 'c'])).toBe(2)
    expect(tokenSimilarity('I dont know', "I don't know.")).toBe(1)
    expect(tokenSimilarity('', '')).toBe(1)
  })

  it('accepts a light edit and rejects answers, translations and run-ons', () => {
    const o = 'so i was thinking we could go to the beach tomorow'
    expect(isFaithfulRewrite(o, 'So I was thinking we could go to the beach tomorrow.')).toBe(true)
    expect(isFaithfulRewrite(o, 'That sounds like a great plan! The weather will be sunny.')).toBe(false)
    expect(isFaithfulRewrite(o, 'তাই আমি ভাবছিলাম আমরা কাল সমুদ্রে যেতে পারি')).toBe(false)
    expect(isFaithfulRewrite(o, `${o}\n${o}`)).toBe(false)
    expect(isFaithfulRewrite(o, '')).toBe(false)
    expect(isFaithfulRewrite(o, `${o} and then we will also go to the mountains and the city and the lake for a week`)).toBe(false)
  })
})

/* ───────────────────────── rewrite timing / ids ───────────────────────── */

describe('rewriteWords', () => {
  const words = [w('a', 'um', 0, 0.2), w('b', 'i', 0.2, 0.4, { brk: 'split' }), w('c', 'dont', 0.4, 0.8), w('d', 'know', 0.8, 1.2)]

  it('pairs unchanged tokens by LCS', () => {
    expect(lcsPairs(['a', 'b', 'c'], ['b', 'x', 'c'])).toEqual([
      [1, 0],
      [2, 2],
    ])
  })

  it('keeps ids and timing of unchanged words and spreads replacements over the replaced span', () => {
    const out = rewriteWords(words, "I don't know.", 'fix1')
    expect(out.map((x) => x.text)).toEqual(['I', "don't", 'know.'])
    // "i" -> "I" and "dont" -> "don't" match after normalisation, so they keep id and time.
    expect(out.map((x) => x.id)).toEqual(['b', 'c', 'd'])
    expect(out[0]).toMatchObject({ start: 0.2, end: 0.4 })
    expect(out[2]).toMatchObject({ start: 0.8, end: 1.2 })
  })

  it('gives inserted words new unique ids inside the sentence span, in order', () => {
    const out = rewriteWords([w('x', 'hello', 0, 0.5), w('y', 'world', 0.5, 1)], 'hello big world', 'p')
    expect(out.map((x) => x.text)).toEqual(['hello', 'big', 'world'])
    expect(out[1].id).toBe('p.0')
    expect(new Set(out.map((x) => x.id)).size).toBe(3)
    for (let i = 1; i < out.length; i++) expect(out[i].start).toBeGreaterThanOrEqual(out[i - 1].start)
    expect(out[0].start).toBe(0)
    expect(out.at(-1)!.end).toBe(1)
  })

  it('reuses ids one-to-one when a run is replaced word for word', () => {
    const out = rewriteWords([w('x', 'teh', 0, 0.5), w('y', 'cat', 0.5, 1)], 'the cat', 'p')
    expect(out.map((x) => [x.id, x.text])).toEqual([
      ['x', 'the'],
      ['y', 'cat'],
    ])
  })

  it('returns [] for empty input', () => {
    expect(rewriteWords([], 'x', 'p')).toEqual([])
    expect(rewriteWords(words, '  ', 'p')).toEqual([])
  })
})

/* ───────────────────────── protocol guard ───────────────────────── */

describe('AI worker protocol guard', () => {
  const msgs = [{ role: 'user', content: 'hi' }]
  it('accepts the documented request shapes', () => {
    expect(isAiRequest({ id: 1, type: 'unload' })).toBe(true)
    expect(isAiRequest({ id: 1, type: 'interrupt' })).toBe(true)
    expect(isAiRequest({ id: 1, type: 'load', device: 'webgpu', tier: 'large', dtype: 'q4f16' })).toBe(true)
    expect(isAiRequest({ id: 1, type: 'generate', device: 'wasm', messages: msgs, maxNewTokens: 16 })).toBe(true)
    expect(isAiRequest({ id: 1, type: 'translate', model: { kind: 'opus', id: 'x', sizeMB: 1 }, texts: ['a'] })).toBe(true)
  })

  it('rejects unknown types, free-form models and bad limits', () => {
    expect(isAiRequest({ id: 1, type: 'eval' })).toBe(false)
    expect(isAiRequest({ id: 1, type: 'load', device: 'cuda' })).toBe(false)
    expect(isAiRequest({ id: 1, type: 'load', device: 'webgpu', tier: 'evil/model' })).toBe(false)
    expect(isAiRequest({ id: 1, type: 'load', device: 'webgpu', dtype: 'fp32' })).toBe(false)
    expect(isAiRequest({ id: 1, type: 'load', device: 'wasm', tier: 'large' })).toBe(false)
    expect(isAiRequest({ id: 1, type: 'generate', device: 'webgpu', messages: msgs, maxNewTokens: MAX_NEW_TOKENS + 1 })).toBe(false)
    expect(isAiRequest({ id: 1, type: 'generate', device: 'webgpu', messages: msgs, maxNewTokens: 1.5 })).toBe(false)
    expect(isAiRequest({ id: 1, type: 'generate', device: 'webgpu', messages: msgs, maxNewTokens: 0 })).toBe(false)
    expect(isAiRequest({ id: '1', type: 'unload' })).toBe(false)
    expect(isAiRequest(null)).toBe(false)
  })

  it('caps chat size and validates roles', () => {
    expect(isChatMessages([])).toBe(false)
    expect(isChatMessages([{ role: 'tool', content: 'x' }])).toBe(false)
    expect(isChatMessages(Array.from({ length: 17 }, () => ({ role: 'user', content: 'x' })))).toBe(false)
    expect(isChatMessages([{ role: 'user', content: 'x'.repeat(32_001) }])).toBe(false)
    expect(isChatMessages([{ role: 'system', content: 's' }, { role: 'user', content: 'u' }])).toBe(true)
  })
})

/* ───────────────────────── tasks with a fake model ───────────────────────── */

describe('task helpers', () => {
  it('names languages, budgets Indic scripts higher and cleans lines', () => {
    expect(languageName('bn')).toBe('Bengali')
    expect(languageName('xx')).toMatch(/same language/)
    expect(budget(100, 'en')).toBe(100)
    expect(budget(100, 'hi')).toBe(300)
    expect(budget(1000, 'bn')).toBe(768)
    expect(cleanLine('  a\u0000b \n c ', 20)).toBe('a b c')
    expect(cleanLine('x'.repeat(30), 20)).toBeNull()
    expect(cleanLine(5, 20)).toBeNull()
  })
})

describe('rateClips', () => {
  it('parses a batched rating answer', async () => {
    const g = model('{"ratings":[{"clip":1,"score":8,"why":"Strong hook"},{"clip":2,"score":3,"why":"Rambling"}]}')
    const r = await rateClips(g, ['a', 'b'])
    expect(r).toEqual([
      { score: 8, why: 'Strong hook' },
      { score: 3, why: 'Rambling' },
    ])
    expect(g.prompts).toHaveLength(1)
    expect(g.prompts[0][1].content).toContain('Clip 2: "b"')
  })

  it('asks one clip at a time for ratings the batch missed', async () => {
    const g = model('{"ratings":[{"clip":1,"score":6}]}', '9')
    expect((await rateClips(g, ['a', 'b'])).map((x) => x.score)).toEqual([6, 9])
    expect(g.prompts).toHaveLength(2)
  })

  it('falls back per clip when the batch is unusable (garbage, out of range, all equal)', async () => {
    expect(parseClipBatch('nope', 2)).toBeNull()
    expect(parseClipBatch('{"ratings":[{"clip":1,"score":42}]}', 2)).toBeNull()
    expect(parseClipBatch('[{"score":5},{"score":5},{"score":5}]', 3)).toBeNull()
    const g = model('I think they are all great', 'seven', '4')
    expect((await rateClips(g, ['a', 'b'])).map((x) => x.score)).toEqual([null, 4])
  })

  it('returns [] for no clips without calling the model', async () => {
    const g = model()
    expect(await rateClips(g, [])).toEqual([])
    expect(g.prompts).toHaveLength(0)
  })
})

describe('writeMeta', () => {
  it('keeps valid titles and topical hashtags, drops generic tags and duplicates', async () => {
    const g = model(
      '{"titles":["Why most people quit after 30 days","why most people quit after 30 days","The habit that changed everything"],"hashtags":["#fyp","#MoneyTips","money tips","#SideHustle"]}',
    )
    const m = await writeMeta(g, 'Most people quit after 30 days because they never track a single number.', 'en')
    expect(m!.titles).toEqual(['Why most people quit after 30 days', 'The habit that changed everything'])
    expect(m!.hashtags).toEqual(['#MoneyTips', '#SideHustle'])
  })

  it('rejects titles in the wrong script and returns null when nothing is usable', () => {
    expect(parseMeta('{"titles":["An English title here"]}', 'আমি আজ একটা গল্প বলব')).toBeNull()
    expect(parseMeta('{"titles":["আজকের সেরা গল্প"]}', 'আমি আজ একটা গল্প বলব')!.titles).toEqual(['আজকের সেরা গল্প'])
    expect(parseMeta('oops', 'x')).toBeNull()
  })
})

describe('titleChapters', () => {
  it('validates each title and keeps nulls for bad ones', async () => {
    const g = model('{"titles":["Chapter 1: Getting started","Here is a title for you","Pricing and plans"]}')
    expect(await titleChapters(g, ['start text', 'middle', 'pricing text'])).toEqual(['Getting started', null, 'Pricing and plans'])
  })

  it('returns all nulls when the answer is unusable', async () => {
    expect(await titleChapters(model('no'), ['a', 'b'])).toEqual([null, null])
    expect(parseChapterTitles('{"titles":[]}', ['a'])).toBeNull()
    expect(validChapterTitle('one two three four five six seven eight nine', 'x')).toBeNull()
    expect(validChapterTitle('"pricing."', 'x')).toBe('Pricing')
  })
})

describe('fixCaption', () => {
  it('accepts a faithful fix', async () => {
    const g = model('{"fixed":"So I was thinking we could go tomorrow."}')
    expect(await fixCaption(g, 'so i was thinking we could go tomorow')).toBe('So I was thinking we could go tomorrow.')
  })

  it('rejects an unfaithful or malformed answer', async () => {
    expect(await fixCaption(model('{"fixed":"Great idea, let us plan the trip!"}'), 'so i was thinking we could go tomorow')).toBeNull()
    expect(await fixCaption(model('broken'), 'hello there')).toBeNull()
    expect(parseFix('{"fixed": 5}', 'x')).toBeNull()
    expect(await fixCaption(model(), '   ')).toBeNull()
  })
})

/* ───────────────────────── fixtures ───────────────────────── */

const PASTA = 'Cooking pasta needs salted boiling water and fresh basil.'
const MONEY = 'Investing money early lets compound interest grow your savings.'
const TRAVEL = 'Travelling by train through mountain villages shows you quiet hidden places.'
const talk = () => script([...Array.from({ length: 22 }, () => PASTA), ...Array.from({ length: 22 }, () => MONEY), ...Array.from({ length: 22 }, () => TRAVEL)], 0.6)

/* ───────────────────────── engine + editor actions with the client mocked ───────────────────────── */

const VIRAL = [
  'Here is the secret nobody tells you about making money online?',
  'Most people quit after 30 days because they never track a single number.',
  'I made my first 10000 dollars when I started posting every morning.',
  'Consistency beats talent and the algorithm rewards it massively.',
  'Start today and measure everything you publish.',
  'That one habit changed my entire business forever.',
  'And honestly the boring part is where the results come from.',
  'So write down one number every day and watch it move.',
]

function project(words: EditorWord[], language = 'en'): Project {
  const p = createProject({ name: 'clip.mp4', type: 'video/mp4', size: 1, width: 1080, height: 1920, duration: (words.at(-1)?.end ?? 1) + 0.5 })
  return { ...p, language, words }
}

function setReady(ready: boolean): void {
  llmStore.set((s) => ({
    ...s,
    enabled: ready,
    status: ready ? 'cached' : 'absent',
    plan: { tier: 'small', device: 'webgpu', dtype: 'q4f16', sizeMB: 495 },
    error: null,
  }))
}

const llmOpts = { enabled: true, device: 'webgpu' as const }

beforeEach(() => {
  fake.replies = []
  fake.calls = []
  fake.loads = []
})
afterEach(() => setReady(false))

describe('LLM engine', () => {
  it('hands out no model until opted in and downloaded', () => {
    setReady(false)
    expect(readyGenerate()).toBeNull()
    llmStore.set((s) => ({ ...s, enabled: true, status: 'absent' }))
    expect(readyGenerate()).toBeNull()
  })

  it('runs the planned model and marks it ready', async () => {
    setReady(true)
    fake.replies = ['ok']
    const g = readyGenerate()!
    expect(await g([{ role: 'user', content: 'x' }], { maxNewTokens: 8 })).toBe('ok')
    expect(fake.calls[0].opts).toMatchObject({ device: 'webgpu', tier: 'small', dtype: 'q4f16', maxNewTokens: 8 })
    expect(llmStore.get().status).toBe('ready')
  })

  it('falls back on model errors (and reports them) but rethrows a cancel', async () => {
    const r = await withFallback(() => Promise.reject(new Error('GPU lost')), 'rules')
    expect(r).toEqual({ value: 'rules', failed: true })
    expect(llmStore.get().error).toBe('GPU lost')
    await expect(withFallback(() => Promise.reject(new DOMException('Aborted', 'AbortError')), 'x')).rejects.toThrow('Aborted')
  })

  it('downloads only on request, loads exactly the planned target and enables AI actions', async () => {
    llmStore.set((s) => ({ ...s, enabled: true, status: 'absent', plan: { tier: 'large', device: 'webgpu', dtype: 'q4f16', sizeMB: 1233 } }))
    expect(fake.loads).toHaveLength(0)
    expect(await downloadModel()).toBe(true)
    expect(fake.loads).toEqual([{ device: 'webgpu', tier: 'large', dtype: 'q4f16' }])
    expect(llmStore.get().status).toBe('ready')
    expect(aiStore.get().llm).toBe(true)
  })
})

describe('detectClips with the LLM', () => {
  it('rates a doubled candidate pool in one batch, blends scores and keeps the reason', async () => {
    loadProject(project(script([...VIRAL, ...VIRAL, ...VIRAL], 0.35)))
    setReady(true)
    const ratings = Array.from({ length: 8 }, (_, i) => ({ clip: i + 1, score: (i * 3) % 11, why: `Reason ${i + 1}` }))
    fake.replies = [JSON.stringify({ ratings })]
    const clips = await detectClips({ maxClips: 2, llm: llmOpts })
    expect(fake.calls).toHaveLength(1)
    expect(clips.length).toBeGreaterThan(0)
    expect(clips.length).toBeLessThanOrEqual(2)
    expect(clips.map((c) => c.id)).toEqual(clips.map((_, k) => `clip-${k + 1}`))
    expect(clips.every((c) => c.llmWhy?.startsWith('Reason'))).toBe(true)
    expect(clips.every((c) => c.reasonParts?.some((p) => p.kind === 'llm'))).toBe(true)
    for (let i = 1; i < clips.length; i++) expect(clips[i - 1].score).toBeGreaterThanOrEqual(clips[i].score)
  })

  it('keeps the heuristic ranking when the model fails', async () => {
    loadProject(project(script([...VIRAL, ...VIRAL, ...VIRAL], 0.35)))
    setReady(false)
    const base = await detectClips({ maxClips: 2 })
    setReady(true)
    fake.replies = [new Error('out of memory')]
    const clips = await detectClips({ maxClips: 2, llm: llmOpts })
    expect(clips.map((c) => c.text)).toEqual(base.map((c) => c.text))
    expect(llmStore.get().error).toBe('out of memory')
  })

  it('does not touch the model when it is not downloaded', async () => {
    loadProject(project(script([...VIRAL, ...VIRAL, ...VIRAL], 0.35)))
    setReady(false)
    await detectClips({ maxClips: 2, llm: llmOpts })
    expect(fake.calls).toHaveLength(0)
  })
})

describe('clipMetadata', () => {
  it('uses rules without a model and LLM titles when ready', async () => {
    loadProject(project(script([...VIRAL, ...VIRAL, ...VIRAL], 0.35)))
    const clip = { start: 0, end: 6, text: VIRAL.slice(0, 2).join(' ') }
    setReady(false)
    const rules = await clipMetadata(clip, llmOpts)
    expect(rules.source).toBe('rules')
    expect(fake.calls).toHaveLength(0)
    setReady(true)
    fake.replies = ['{"titles":["Why most people quit early"],"hashtags":["#MoneyTips"]}']
    const ai = await clipMetadata(clip, llmOpts)
    expect(ai.source).toBe('llm')
    expect(ai.titles[0]).toBe('Why most people quit early')
    expect(ai.hashtags[0]).toBe('#MoneyTips')
  })
})

describe('Fix this caption', () => {
  const words = () => [w('a', 'um', 0, 0.3), w('b', 'i', 0.3, 0.5), w('c', 'dont', 0.5, 0.9), w('d', 'know.', 0.9, 1.3), w('e', 'Next', 2, 2.4), w('f', 'one.', 2.4, 2.8)]

  it('targets the sentence at the selected word and proposes a rule fix without a model', async () => {
    loadProject(project(words()))
    setUi({ selectedWordId: 'c' })
    const target = captionTarget()!
    expect(target.ids).toEqual(['a', 'b', 'c', 'd'])
    setReady(false)
    const p = await proposeFix(target, llmOpts)
    expect(p).toMatchObject({ fixed: "I don't know.", source: 'rules' })
  })

  it('uses a faithful LLM fix and falls back to rules on an unfaithful one', async () => {
    loadProject(project(words()))
    setUi({ selectedWordId: 'b' })
    setReady(true)
    fake.replies = ['{"fixed":"I don\'t know!"}']
    expect((await proposeFix(captionTarget()!, llmOpts)).source).toBe('llm')
    fake.replies = ['{"fixed":"Nobody knows anything about the future of the stock market."}']
    expect((await proposeFix(captionTarget()!, llmOpts)).source).toBe('rules')
  })

  it('applies as one undo step, keeping ids and timing, and refuses a stale proposal', async () => {
    loadProject(project(words()))
    setUi({ selectedWordId: 'b' })
    setReady(false)
    const before = getProject()!.words.map((x) => x.text).join(' ')
    const proposal = await proposeFix(captionTarget()!)
    expect(applyFix(proposal)).toBe(true)
    const after = getProject()!.words
    expect(after.map((x) => x.text).join(' ')).toBe("I don't know. Next one.")
    expect(after.find((x) => x.text === 'know.')!.id).toBe('d')
    expect(applyFix(proposal)).toBe(false)
    undo()
    expect(getProject()!.words.map((x) => x.text).join(' ')).toBe(before)
  })
})

describe('generateChapters (YouTube chapters) with the LLM', () => {
  const opts = { introTitle: 'Intro', heading: 'Chapters' }

  it('uses heuristic titles without a model', async () => {
    loadProject(project(talk()))
    setReady(false)
    const r = await generateChapters({ ...opts, llm: llmOpts })
    expect(r.llmUsed).toBe(false)
    expect(r.chapters.length).toBeGreaterThanOrEqual(2)
    expect(r.chapters[0].title).toBe('Intro')
    expect(fake.calls).toHaveLength(0)
  })

  it('names chapters in one batched call, keeps Intro and heuristics for rejected titles, adds a summary', async () => {
    loadProject(project(talk()))
    setReady(false)
    const rules = (await generateChapters(opts)).chapters
    expect(rules.length).toBeGreaterThanOrEqual(2)
    setReady(true)
    const titles = rules.slice(1).map((_, i) => (i === 0 ? 'Saving money early' : 'Sure here is a title'))
    fake.replies = [JSON.stringify({ titles }), 'A short video about cooking pasta, investing early and slow travel.']
    const r = await generateChapters({ ...opts, llm: llmOpts })
    expect(fake.calls).toHaveLength(2)
    expect(r.llmUsed).toBe(true)
    expect(r.chapters[0].title).toBe('Intro')
    expect(r.chapters[1].title).toBe('Saving money early')
    expect(r.chapters.slice(2).map((c) => c.title)).toEqual(rules.slice(2).map((c) => c.title))
    expect(r.summary).toMatch(/^A short video/)
    expect(r.description).toContain('Saving money early')
  })

  it('falls back to the heuristic chapters when the model fails', async () => {
    loadProject(project(talk()))
    setReady(false)
    const rules = (await generateChapters(opts)).chapters
    setReady(true)
    fake.replies = [new Error('device lost'), new Error('device lost')]
    const r = await generateChapters({ ...opts, llm: llmOpts })
    expect(r.llmUsed).toBe(false)
    expect(r.chapters.map((c) => c.title)).toEqual(rules.map((c) => c.title))
  })
})
