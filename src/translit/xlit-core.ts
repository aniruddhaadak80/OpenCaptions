/**
 * IndicXlit (AI4Bharat, MIT) native → Roman decoding, independent of the ONNX runtime so it
 * can be unit-tested with a fake session. The ONNX export (wasi-master/indicxlit-onnx, int8,
 * ~13 MB for the Indic → English pair) has a one-shot encoder and a single-step decoder with
 * its own self-attention cache:
 *
 *   encoder(src int64[1,S]) → cross_k, cross_v  float32[6,1,4,S,64]
 *   decoder(token int64[B,1], pos int64[1], self_k, self_v float32[6,B,4,T,64], cross_k, cross_v)
 *     → logp float32[B,54], new_k, new_v float32[6,B,4,T+1,64]
 *
 * Source = "__<lang>__" tag + one token per character + "</s>". Decoding starts from "</s>"
 * (fairseq convention) and stops at "</s>".
 */

export const XLIT_REPO = 'wasi-master/indicxlit-onnx'
/** Pinned revision so a repo update can't change what users download. */
export const XLIT_REVISION = 'd9399ad9426d6e78ffd9a6b1792adb91e480776c'
export const XLIT_FILES = {
  encoder: 'indicxlit-latin-encoder.int8.onnx',
  decoder: 'indicxlit-latin-decoder.int8.onnx',
  vocab: 'indicxlit-latin-vocab.txt',
} as const
/** Encoder 6.8 MB + decoder 6.1 MB + vocab. */
export const XLIT_SIZE_MB = 13

export function xlitUrl(file: string): string {
  return `https://huggingface.co/${XLIT_REPO}/resolve/${XLIT_REVISION}/${file}`
}

export interface XlitVocab {
  src: Map<string, number>
  tgt: string[]
}

const EOS = 2
const UNK = 3
const MAX_STEPS = 40

/** Parse the "s\t<token>" / "t\t<token>" vocabulary file. */
export function parseVocab(text: string): XlitVocab {
  const src = new Map<string, number>()
  const tgt: string[] = []
  let s = 0
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue
    const tab = line.indexOf('\t')
    if (tab < 0) continue
    const side = line.slice(0, tab)
    const tok = line.slice(tab + 1)
    if (side === 's') src.set(tok, s++)
    else if (side === 't') tgt.push(tok)
  }
  if (!src.size || !tgt.length) throw new Error('IndicXlit vocabulary is empty or malformed')
  return { src, tgt }
}

/** Source ids for one word: language tag, characters, end of sentence. */
export function encodeWord(word: string, lang: string, vocab: XlitVocab): number[] {
  const tag = vocab.src.get(`__${lang}__`)
  if (tag === undefined) throw new Error(`IndicXlit has no language tag for ${lang}`)
  const ids = [tag]
  for (const ch of word.normalize('NFC')) ids.push(vocab.src.get(ch) ?? UNK)
  ids.push(EOS)
  return ids
}

/** What the decoder loop needs from an ONNX runtime (real or fake). */
export interface XlitRunner {
  /** Encode source ids; returns an opaque encoder state. */
  encode(ids: number[]): Promise<unknown>
  /** One decoder step: log-probs over the target vocab and the new cache. */
  step(token: number, pos: number, cache: unknown, enc: unknown): Promise<{ logp: ArrayLike<number>; cache: unknown }>
  /** An empty self-attention cache. */
  emptyCache(): unknown
}

/** Greedy decode of one word. Returns the raw Roman string (lower-case Latin letters). */
export async function decodeWord(word: string, lang: string, vocab: XlitVocab, runner: XlitRunner): Promise<string> {
  const enc = await runner.encode(encodeWord(word, lang, vocab))
  let cache = runner.emptyCache()
  let token = EOS
  let out = ''
  const limit = Math.min(MAX_STEPS, Array.from(word).length * 3 + 4)
  for (let step = 0; step < limit; step++) {
    const r = await runner.step(token, step + 1, cache, enc)
    cache = r.cache
    let best = 0
    for (let i = 1; i < r.logp.length; i++) if (r.logp[i] > r.logp[best]) best = i
    if (best === EOS) break
    const tok = vocab.tgt[best] ?? ''
    // Specials (<s>, <pad>, <unk>, language tags, "madeupword") never belong in the output.
    if (/^[a-z]$/.test(tok)) out += tok
    token = best
  }
  return out
}

/**
 * Nudge IndicXlit's dictionary-style output towards social-media spelling: Hindi words keep
 * a single final "a" (kyaa → kya, accha), since the long final vowel is the default anyway.
 */
export function polishModelOutput(roman: string, lang: string): string {
  let r = roman.toLowerCase()
  if (lang === 'hi' && r.length > 3 && r.endsWith('aa') && !r.endsWith('aaa')) r = r.slice(0, -1)
  return r
}
