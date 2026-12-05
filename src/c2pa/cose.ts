import { concat, type Bytes } from './der'

/** Minimal deterministic CBOR encoder for the COSE_Sign1 structure (RFC 9052). */
export type Cbor = number | string | Uint8Array | null | Cbor[] | Map<number | string, Cbor> | { tag: number; value: Cbor }

function head(major: number, n: number): Uint8Array {
  const m = major << 5
  if (n < 24) return Uint8Array.of(m | n)
  if (n < 0x100) return Uint8Array.of(m | 24, n)
  if (n < 0x10000) return Uint8Array.of(m | 25, n >> 8, n & 0xff)
  if (n < 0x100000000) return Uint8Array.of(m | 26, (n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff)
  throw new Error('cbor: length too large')
}

export function cbor(v: Cbor): Bytes {
  if (v === null) return Uint8Array.of(0xf6)
  if (typeof v === 'number') {
    if (!Number.isInteger(v)) throw new Error('cbor: integers only')
    return v >= 0 ? concat(head(0, v)) : concat(head(1, -1 - v))
  }
  if (typeof v === 'string') {
    const b = new TextEncoder().encode(v)
    return concat(head(3, b.length), b)
  }
  if (v instanceof Uint8Array) return concat(head(2, v.length), v)
  if (Array.isArray(v)) return concat(head(4, v.length), ...v.map(cbor))
  if (v instanceof Map) {
    const parts: Uint8Array[] = [head(5, v.size)]
    for (const [k, val] of v) parts.push(cbor(k), cbor(val))
    return concat(...parts)
  }
  return concat(head(6, v.tag), cbor(v.value))
}

const COSE_ALG_ES256 = -7
const X5CHAIN = 33
const SIGN1_TAG = 18

/**
 * Sign C2PA claim bytes as a tagged, detached COSE_Sign1 with the certificate chain in the
 * protected header, padded to exactly `reserveSize` bytes when that is possible (c2pa-rs
 * reserves the signature box before signing and fills it afterwards).
 */
export async function coseSign1(claim: Uint8Array, key: CryptoKey, chain: readonly Uint8Array[], reserveSize = 0): Promise<Bytes> {
  const x5 = chain.length === 1 ? chain[0] : [...chain]
  const protectedBytes = cbor(
    new Map<number, Cbor>([
      [1, COSE_ALG_ES256],
      [X5CHAIN, x5 as Cbor],
    ]),
  )
  const toSign = cbor(['Signature1', protectedBytes, new Uint8Array(0), claim])
  const signature = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, toSign))
  const build = (pad: number) =>
    cbor({
      tag: SIGN1_TAG,
      value: [protectedBytes, new Map<string, Cbor>([['pad', new Uint8Array(pad)]]), null, signature],
    })
  let pad = 0
  let out = build(pad)
  if (reserveSize > out.length) {
    // The length prefix of the pad grows at 24 / 256 / 65536 bytes: settle in a few steps.
    for (let i = 0; i < 4 && out.length !== reserveSize; i++) {
      pad = Math.max(0, pad + (reserveSize - out.length))
      out = build(pad)
    }
    while (out.length > reserveSize && pad > 0) out = build(--pad)
  }
  return out
}
