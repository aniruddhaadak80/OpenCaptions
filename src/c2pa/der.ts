/**
 * Just enough DER (ASN.1) encoding to build an X.509 v3 certificate in the browser.
 * Encoding only: nothing here parses untrusted input.
 */

export type Bytes = Uint8Array<ArrayBuffer>

export function concat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

function length(n: number): Uint8Array {
  if (n < 0x80) return Uint8Array.of(n)
  const bytes: number[] = []
  while (n > 0) {
    bytes.unshift(n & 0xff)
    n = Math.floor(n / 256)
  }
  return Uint8Array.of(0x80 | bytes.length, ...bytes)
}

export function tlv(tag: number, value: Uint8Array): Bytes {
  return concat(Uint8Array.of(tag), length(value.length), value)
}

export const seq = (...items: Uint8Array[]): Bytes => tlv(0x30, concat(...items))
export const set = (...items: Uint8Array[]): Bytes => tlv(0x31, concat(...items))
export const octets = (v: Uint8Array): Bytes => tlv(0x04, v)
export const bool = (v: boolean): Bytes => tlv(0x01, Uint8Array.of(v ? 0xff : 0))
export const utf8 = (s: string): Bytes => tlv(0x0c, new TextEncoder().encode(s))
/** BIT STRING with no unused bits. */
export const bits = (v: Uint8Array, unused = 0): Bytes => tlv(0x03, concat(Uint8Array.of(unused), v))
/** Context-specific constructed tag [n] (EXPLICIT). */
export const explicit = (n: number, v: Uint8Array): Bytes => tlv(0xa0 | n, v)
/** Context-specific primitive tag [n] (IMPLICIT). */
export const implicit = (n: number, v: Uint8Array): Bytes => tlv(0x80 | n, v)

/** Unsigned big-endian integer bytes as a DER INTEGER (minimal, positive). */
export function uint(v: Uint8Array): Bytes {
  let i = 0
  while (i < v.length - 1 && v[i] === 0) i++
  let body = v.slice(i)
  if (body[0] & 0x80) body = concat(Uint8Array.of(0), body)
  return tlv(0x02, body)
}

export const int = (n: number): Bytes => {
  const b: number[] = []
  do {
    b.unshift(n & 0xff)
    n = Math.floor(n / 256)
  } while (n > 0)
  return uint(Uint8Array.from(b))
}

export function oid(dotted: string): Bytes {
  const parts = dotted.split('.').map(Number)
  if (parts.length < 2 || parts.some((p) => !Number.isInteger(p) || p < 0)) throw new Error(`bad OID ${dotted}`)
  const out: number[] = [parts[0] * 40 + parts[1]]
  for (const p of parts.slice(2)) {
    const chunk: number[] = [p & 0x7f]
    let v = Math.floor(p / 128)
    while (v > 0) {
      chunk.unshift((v & 0x7f) | 0x80)
      v = Math.floor(v / 128)
    }
    out.push(...chunk)
  }
  return tlv(0x06, Uint8Array.from(out))
}

const pad2 = (n: number) => String(n).padStart(2, '0')

/** UTCTime for years 1950-2049, GeneralizedTime after (RFC 5280 §4.1.2.5). */
export function time(d: Date): Bytes {
  const y = d.getUTCFullYear()
  const rest = `${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}Z`
  if (y >= 1950 && y < 2050) return tlv(0x17, new TextEncoder().encode(`${pad2(y % 100)}${rest}`))
  return tlv(0x18, new TextEncoder().encode(`${y}${rest}`))
}

/** WebCrypto ECDSA signatures are raw r||s; X.509 wants SEQUENCE { INTEGER r, INTEGER s }. */
export function ecdsaRawToDer(raw: Uint8Array): Bytes {
  const half = raw.length / 2
  return seq(uint(raw.slice(0, half)), uint(raw.slice(half)))
}
