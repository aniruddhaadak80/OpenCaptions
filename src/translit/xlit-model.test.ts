// @vitest-environment node
/**
 * Real IndicXlit model through onnxruntime-node. Opt-in (downloads ~13 MB): set
 * XLIT_MODEL_DIR to a folder holding the three files from wasi-master/indicxlit-onnx.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { decodeWord, parseVocab, polishModelOutput, XLIT_FILES, type XlitRunner } from './xlit-core'

const dir = process.env.XLIT_MODEL_DIR ?? ''
const have = !!dir && existsSync(join(dir, XLIT_FILES.encoder))

describe.skipIf(!have)('IndicXlit ONNX (real model)', () => {
  it('transliterates Bengali and Hindi words', async () => {
    const ort = await import('onnxruntime-node')
    const enc = await ort.InferenceSession.create(join(dir, XLIT_FILES.encoder))
    const dec = await ort.InferenceSession.create(join(dir, XLIT_FILES.decoder))
    const vocab = parseVocab(readFileSync(join(dir, XLIT_FILES.vocab), 'utf8'))
    const runner: XlitRunner = {
      encode: (ids) => enc.run({ src: new ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length]) }),
      emptyCache: () => ({ k: new ort.Tensor('float32', new Float32Array(0), [6, 1, 4, 0, 64]), v: new ort.Tensor('float32', new Float32Array(0), [6, 1, 4, 0, 64]) }),
      step: async (token, pos, cache, e) => {
        const c = cache as { k: InstanceType<typeof ort.Tensor>; v: InstanceType<typeof ort.Tensor> }
        const eo = e as Record<string, InstanceType<typeof ort.Tensor>>
        const r = await dec.run({
          token: new ort.Tensor('int64', BigInt64Array.from([BigInt(token)]), [1, 1]),
          pos: new ort.Tensor('int64', BigInt64Array.from([BigInt(pos)]), [1]),
          self_k: c.k,
          self_v: c.v,
          cross_k: eo.cross_k,
          cross_v: eo.cross_v,
        })
        return { logp: r.logp.data as Float32Array, cache: { k: r.new_k, v: r.new_v } }
      },
    }
    const run = async (w: string, l: 'bn' | 'hi') => polishModelOutput(await decodeWord(w, l, vocab, runner), l)
    expect(await run('নমস্কার', 'bn')).toBe('namaskar')
    expect(await run('ভালোবাসি', 'bn')).toBe('bhalobasi')
    expect(await run('কেমন', 'bn')).toBe('kemon')
    expect(await run('नमस्ते', 'hi')).toBe('namaste')
    expect(await run('क्या', 'hi')).toBe('kya')
    expect(await run('दोस्त', 'hi')).toBe('dost')
  }, 60_000)
})
