import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createProject, type Project } from '../../state/project'
import { getProject, loadProject, undo } from '../../state/store'
import type { EditorWord } from '../../timeline/edit'

// Translation: a deterministic fake ("[hi] <line>") instead of the model worker.
vi.mock('../../ai/client', () => ({
  translateTexts: vi.fn(async (_m: unknown, texts: string[]) => texts.map((t) => `[tr] ${t}`)),
}))

import { dubSource, generateDub, removeDub, setDub, setDubLine } from '../actions'
import { translateLines, translationRoute } from '../translate'
import { loadDubAudio } from '../../state/persist'
import { withDub } from '../apply'
import { dubOf } from '../settings'

const w = (id: string, text: string, start: number, end: number): EditorWord => ({ id, text, start, end })

function project(): Project {
  const p = createProject({ name: 'clip.mp4', type: 'video/mp4', size: 1, width: 1080, height: 1920, duration: 8 })
  return {
    ...p,
    language: 'en',
    words: [
      w('w1', 'Hello', 0.5, 0.9),
      w('w2', 'everyone.', 0.9, 1.6),
      w('w3', 'This', 3, 3.3),
      w('w4', 'is', 3.3, 3.5),
      w('w5', 'free.', 3.5, 4.2),
    ],
  }
}

beforeEach(() => {
  ;(globalThis as { __OC_FAKE_TTS__?: boolean }).__OC_FAKE_TTS__ = true
  loadProject(project())
})
afterEach(() => {
  delete (globalThis as { __OC_FAKE_TTS__?: boolean }).__OC_FAKE_TTS__
  delete (globalThis as { Translator?: unknown }).Translator
})

describe('generateDub', () => {
  it('translates, voices and stores every line, then switches captions to the dub language', async () => {
    const stages: string[] = []
    const r = await generateDub({ target: 'hi', engine: 'kokoro', voice: 'hf_alpha', captions: 'translated' }, (s) => stages.push(s))
    expect(r.lines).toBe(2)
    expect(r.via).toBe('model')
    const p = getProject()!
    const d = dubOf(p)
    expect(d.enabled).toBe(true)
    expect(d.segments.map((s) => s.text)).toEqual(['[tr] Hello everyone.', '[tr] This is free.'])
    expect(d.segments[0]).toMatchObject({ start: 0.5, end: 1.6, src: 'Hello everyone.' })
    expect(p.language).toBe('hi')
    expect(p.words.map((x) => x.text).join(' ')).toBe('[tr] Hello everyone. [tr] This is free.')
    // Captions stay inside each original line's span.
    expect(Math.min(...p.words.map((x) => x.start))).toBeCloseTo(0.5)
    expect(Math.max(...p.words.map((x) => x.end))).toBeCloseTo(4.2)
    const stored = await loadDubAudio(p.id, d.audioKey)
    expect(Object.keys(stored!.clips)).toHaveLength(2)
    expect(stages).toContain('speak')
    // One undo step brings the original captions back.
    undo()
    expect(getProject()!.language).toBe('en')
    expect(getProject()!.dub).toBeUndefined()
  })

  it('bilingual keeps the original captions and adds the translation as a second line', async () => {
    await generateDub({ target: 'hi', engine: 'kokoro', voice: 'hf_alpha', captions: 'bilingual' }, () => undefined)
    const p = getProject()!
    expect(p.language).toBe('en')
    expect(p.subtitles?.map((c) => c.text)).toEqual(['[tr] Hello everyone.', '[tr] This is free.'])
  })

  it('re-voicing after a translated dub reuses the original lines (never translates a translation)', async () => {
    await generateDub({ target: 'hi', engine: 'kokoro', voice: 'hf_alpha', captions: 'translated' }, () => undefined)
    const src = dubSource(getProject()!)
    expect(src.fromDub).toBe(true)
    expect(src.sourceLang).toBe('en')
    expect(src.lines.map((l) => l.src)).toEqual(['Hello everyone.', 'This is free.'])
    await generateDub({ target: 'hi', engine: 'kokoro', voice: 'hm_omega', captions: 'translated' }, () => undefined)
    expect(dubOf(getProject()!).segments.map((s) => s.text)).toEqual(['[tr] Hello everyone.', '[tr] This is free.'])
    expect(dubOf(getProject()!).voice).toBe('hm_omega')
  })

  it('system voices store no audio and are not exportable', async () => {
    await generateDub({ target: 'hi', engine: 'system', voice: '', captions: 'original' }, () => undefined)
    const p = getProject()!
    expect(dubOf(p).audioKey).toBe('')
    expect(p.language).toBe('en')
    const r = await withDub(null, p, [{ start: 0, end: 8 }], 8)
    expect(r.dubbed).toBe(false)
  })

  it('exports: the dub is mixed over a silent base when the source has no audio', async () => {
    await generateDub({ target: 'hi', engine: 'kokoro', voice: 'hf_alpha', captions: 'translated' }, () => undefined)
    const r = await withDub(null, getProject()!, [{ start: 0, end: 8 }], 8)
    expect(r.dubbed).toBe(true)
    expect(r.audio!.channels[0].length).toBe(8 * 48000)
    expect(r.track!.lines.map((l) => l.start)).toEqual([0.5, 3])
    // Silence where nobody speaks, sound where the lines are.
    const c = r.audio!.channels[0]
    const energy = (a: number, b: number) => c.subarray(a * 48000, b * 48000).reduce((s, v) => s + v * v, 0)
    expect(energy(0, 0.4)).toBe(0)
    expect(energy(0.6, 1.5)).toBeGreaterThan(1)
  })

  it('editing a line updates the dub text and the caption words in its span', async () => {
    await generateDub({ target: 'hi', engine: 'kokoro', voice: 'hf_alpha', captions: 'translated' }, () => undefined)
    const id = dubOf(getProject()!).segments[1].id
    setDubLine(id, 'यह मुफ़्त है')
    const p = getProject()!
    expect(dubOf(p).segments[1].text).toBe('यह मुफ़्त है')
    expect(p.words.map((x) => x.text).join(' ')).toBe('[tr] Hello everyone. यह मुफ़्त है')
  })

  it('mix settings and removal', async () => {
    await generateDub({ target: 'hi', engine: 'kokoro', voice: 'hf_alpha', captions: 'original' }, () => undefined)
    setDub({ originalDb: -60, dubDb: 3 })
    expect(dubOf(getProject()!)).toMatchObject({ originalDb: -60, dubDb: 3 })
    removeDub()
    expect(getProject()!.dub).toBeUndefined()
  })

  it('needs captions first', async () => {
    loadProject({ ...project(), words: [] })
    await expect(generateDub({ target: 'hi', engine: 'kokoro', voice: 'hf_alpha', captions: 'translated' }, () => undefined)).rejects.toThrow(/captions/i)
  })
})

describe('translation route', () => {
  it('prefers Chrome’s built-in Translator when it has the pair', async () => {
    const translate = vi.fn(async (t: string) => `<${t}>`)
    ;(globalThis as { Translator?: unknown }).Translator = {
      availability: vi.fn(async () => 'available'),
      create: vi.fn(async () => ({ translate, destroy: vi.fn() })),
    }
    expect(await translationRoute('en', 'hi')).toEqual({ kind: 'chrome' })
    const r = await translateLines(['a', 'b'], 'en', 'hi')
    expect(r).toEqual({ texts: ['<a>', '<b>'], via: 'chrome' })
  })

  it('falls back to the on-device model when Chrome lacks the pair', async () => {
    ;(globalThis as { Translator?: unknown }).Translator = { availability: vi.fn(async () => 'unavailable'), create: vi.fn() }
    expect(await translationRoute('en', 'hi')).toMatchObject({ kind: 'model' })
    expect((await translateLines(['a'], 'en', 'hi')).via).toBe('model')
  })

  it('same language is a no-op', async () => {
    expect(await translationRoute('hi', 'hi')).toBeNull()
    expect(await translateLines(['x'], 'hi', 'hi')).toEqual({ texts: ['x'], via: 'none' })
  })
})
