import { describe, expect, it } from 'vitest'
import { decodeWord, encodeWord, parseVocab, polishModelOutput, xlitUrl, XLIT_REVISION, type XlitRunner } from './xlit-core'
import { isXlitResponse, isXlitWords, MAX_XLIT_WORDS } from './xlit-protocol'

// Same layout as indicxlit-latin-vocab.txt: source specials, characters, language tags; then the target side.
const VOCAB = ['s\t<s>', 's\t<pad>', 's\t</s>', 's\t<unk>', 's\tক', 's\tি', 's\t__bn__', 's\t__hi__', 't\t<s>', 't\t<pad>', 't\t</s>', 't\t<unk>', 't\ta', 't\tk', 't\ti', 't\t__en__'].join('\n')

describe('IndicXlit core', () => {
  it('parses the two-sided vocabulary', () => {
    const v = parseVocab(VOCAB)
    expect(v.src.get('ক')).toBe(4)
    expect(v.src.get('__bn__')).toBe(6)
    expect(v.tgt).toEqual(['<s>', '<pad>', '</s>', '<unk>', 'a', 'k', 'i', '__en__'])
    expect(() => parseVocab('garbage')).toThrow()
  })

  it('encodes tag + characters + eos, unknown characters as <unk>', () => {
    const v = parseVocab(VOCAB)
    expect(encodeWord('কি', 'bn', v)).toEqual([6, 4, 5, 2])
    expect(encodeWord('কx', 'hi', v)).toEqual([7, 4, 3, 2])
    expect(() => encodeWord('ক', 'ta', v)).toThrow(/ta/)
  })

  it('greedy-decodes until </s>, passing the cache and 1-based positions', async () => {
    const v = parseVocab(VOCAB)
    const plan = [5, 6, 7, 2] // k, i, a special tag (dropped), </s>
    const seen: { token: number; pos: number; cache: unknown }[] = []
    const runner: XlitRunner = {
      encode: async (ids) => ({ ids }),
      emptyCache: () => 0,
      step: async (token, pos, cache) => {
        seen.push({ token, pos, cache })
        const logp = new Float32Array(v.tgt.length).fill(-10)
        logp[plan[pos - 1]] = 0
        return { logp, cache: (cache as number) + 1 }
      },
    }
    expect(await decodeWord('কি', 'bn', v, runner)).toBe('ki')
    expect(seen.map((s) => s.token)).toEqual([2, 5, 6, 7])
    expect(seen.map((s) => s.pos)).toEqual([1, 2, 3, 4])
    expect(seen.map((s) => s.cache)).toEqual([0, 1, 2, 3])
  })

  it('stops at a step limit even if the model never emits </s>', async () => {
    const v = parseVocab(VOCAB)
    let steps = 0
    const runner: XlitRunner = {
      encode: async () => null,
      emptyCache: () => null,
      step: async () => {
        steps++
        const logp = new Float32Array(v.tgt.length).fill(-1)
        logp[4] = 0
        return { logp, cache: null }
      },
    }
    const out = await decodeWord('ক', 'bn', v, runner)
    expect(steps).toBeLessThanOrEqual(7)
    expect(out).toMatch(/^a+$/)
  })

  it('polishes Hindi long final a', () => {
    expect(polishModelOutput('kyaa', 'hi')).toBe('kya')
    expect(polishModelOutput('baar', 'hi')).toBe('baar')
    expect(polishModelOutput('Bhalobasa', 'bn')).toBe('bhalobasa')
  })

  it('pins the model revision', () => {
    expect(xlitUrl('x.onnx')).toBe(`https://huggingface.co/wasi-master/indicxlit-onnx/resolve/${XLIT_REVISION}/x.onnx`)
  })
})

describe('worker protocol guards', () => {
  it('accepts only bounded, typed word lists', () => {
    expect(isXlitWords([{ word: 'ক', lang: 'bn' }])).toBe(true)
    expect(isXlitWords([{ word: 'ক', lang: 'ta' }])).toBe(false)
    expect(isXlitWords([{ word: '', lang: 'bn' }])).toBe(false)
    expect(isXlitWords([{ word: 'x'.repeat(49), lang: 'hi' }])).toBe(false)
    expect(isXlitWords(Array.from({ length: MAX_XLIT_WORDS + 1 }, () => ({ word: 'क', lang: 'hi' })))).toBe(false)
    expect(isXlitWords('nope')).toBe(false)
  })

  it('validates replies', () => {
    expect(isXlitResponse({ id: 1, type: 'ok', result: ['a'] })).toBe(true)
    expect(isXlitResponse({ id: 1, type: 'ok', result: [1] })).toBe(false)
    expect(isXlitResponse({ id: 1, type: 'progress', progress: { stage: 'download', progress: 0.5 } })).toBe(true)
    expect(isXlitResponse({ id: 1, type: 'error', message: 'x' })).toBe(true)
    expect(isXlitResponse({ type: 'ok', result: [] })).toBe(false)
  })
})
