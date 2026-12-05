import { deflateSync, Inflate } from 'fflate'

/**
 * A small, defensive ZIP reader/writer for .ocproj files.
 *
 * Writing keeps big media zero-copy: a stored (uncompressed) entry is a slice of the original
 * Blob, so saving a 500 MB video does not need 500 MB of extra memory. Reading parses the central
 * directory itself and hands stored entries back as Blob slices of the picked file.
 *
 * Reading treats the archive as hostile: entry names are checked against a strict pattern (no
 * "..", no absolute or drive paths, no backslashes, no control characters), sizes are capped
 * before anything is inflated, entries may not overlap (overlapping-entry zip bombs), inflation
 * stops at the declared size, and every entry's CRC-32 is verified. Nothing is ever written to a
 * file system, so even a name that slipped through could not escape a folder.
 */

export class ZipError extends Error {
  constructor(
    message: string,
    readonly code: 'not-zip' | 'too-large' | 'unsafe-name' | 'unsupported' | 'corrupt' | 'bomb' | 'too-many',
  ) {
    super(message)
    this.name = 'ZipError'
  }
}

export interface ZipLimits {
  /** Whole archive. */
  maxArchiveBytes: number
  /** Any single entry, uncompressed. */
  maxEntryBytes: number
  /** Sum of all entries, uncompressed. */
  maxTotalBytes: number
  maxEntries: number
  /** Largest allowed uncompressed / compressed ratio for deflated entries. */
  maxRatio: number
}

export const GiB = 1024 * 1024 * 1024
export const MiB = 1024 * 1024

export const DEFAULT_LIMITS: ZipLimits = {
  maxArchiveBytes: 2 * GiB,
  maxEntryBytes: 2 * GiB,
  maxTotalBytes: 2 * GiB,
  maxEntries: 256,
  maxRatio: 200,
}

// ── CRC-32 ────────────────────────────────────────────────────────────────

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

export function crc32Update(crc: number, data: Uint8Array): number {
  let c = ~crc >>> 0
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8)
  return ~c >>> 0
}

export const crc32 = (data: Uint8Array) => crc32Update(0, data)

const CHUNK = 4 * MiB

async function crc32Blob(blob: Blob, onChunk?: (done: number) => void): Promise<number> {
  let crc = 0
  for (let at = 0; at < blob.size; at += CHUNK) {
    crc = crc32Update(crc, new Uint8Array(await blob.slice(at, at + CHUNK).arrayBuffer()))
    onChunk?.(Math.min(blob.size, at + CHUNK))
  }
  return crc
}

// ── names ─────────────────────────────────────────────────────────────────

const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/

/** True for a relative, forward-slash path of plain segments: the only names we read or write. */
export function isSafeEntryName(name: string): boolean {
  if (!name || name.length > 255) return false
  if (name.startsWith('/') || name.includes('\\') || name.includes(':')) return false
  for (let i = 0; i < name.length; i++) {
    const c = name.charCodeAt(i)
    if (c < 0x20 || c === 0x7f) return false
  }
  const parts = name.split('/')
  if (parts.length > 3) return false
  return parts.every((p) => p !== '.' && p !== '..' && SEGMENT.test(p) && !p.includes('..'))
}

/** A file name reduced to the safe segment alphabet, keeping its extension. */
export function safeSegment(name: string, fallback = 'file'): string {
  const dot = name.lastIndexOf('.')
  const ext = dot > 0 ? name.slice(dot + 1).replace(/[^A-Za-z0-9]/g, '').slice(0, 8).toLowerCase() : ''
  const stem = (dot > 0 ? name.slice(0, dot) : name)
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '')
    .slice(0, 80)
  return `${stem || fallback}${ext ? `.${ext}` : ''}`
}

// ── writer ────────────────────────────────────────────────────────────────

export interface ZipInput {
  name: string
  data: Uint8Array | Blob
  /** Deflate this entry (JSON and text). Media is stored as-is: it is already compressed. */
  compress?: boolean
}

function dosDateTime(d: Date): { time: number; date: number } {
  const year = Math.max(1980, d.getFullYear())
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  }
}

/** Build a ZIP as a Blob. Stored entries reference their source Blob without copying it. */
export async function writeZip(entries: readonly ZipInput[], opts: { now?: Date; onProgress?: (p: number) => void } = {}): Promise<Blob> {
  const { time, date } = dosDateTime(opts.now ?? new Date())
  const enc = new TextEncoder()
  const parts: BlobPart[] = []
  const central: Uint8Array[] = []
  const names = new Set<string>()
  let offset = 0
  const total = entries.reduce((s, e) => s + (e.data instanceof Blob ? e.data.size : e.data.length), 0) || 1
  let hashed = 0
  for (const e of entries) {
    if (!isSafeEntryName(e.name)) throw new ZipError(`Unsafe entry name: ${e.name}`, 'unsafe-name')
    if (names.has(e.name)) throw new ZipError(`Duplicate entry: ${e.name}`, 'corrupt')
    names.add(e.name)
    const name = enc.encode(e.name)
    let body: Uint8Array | Blob
    let crc: number
    let usize: number
    let method = 0
    if (e.data instanceof Blob && !e.compress) {
      const before = hashed
      crc = await crc32Blob(e.data, (d) => opts.onProgress?.((before + d) / total))
      hashed += e.data.size
      usize = e.data.size
      body = e.data
    } else {
      const raw = e.data instanceof Blob ? new Uint8Array(await e.data.arrayBuffer()) : e.data
      crc = crc32(raw)
      usize = raw.length
      hashed += raw.length
      if (e.compress) {
        body = deflateSync(raw, { level: 6 })
        method = 8
      } else body = raw
      opts.onProgress?.(hashed / total)
    }
    const csize = body instanceof Blob ? body.size : body.length
    if (offset + csize + 30 + name.length > 0xfffffff0) throw new ZipError('Project file would be larger than 4 GB', 'too-large')
    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, 0x04034b50, true)
    local.setUint16(4, 20, true)
    local.setUint16(6, 0x0800, true) // UTF-8 names
    local.setUint16(8, method, true)
    local.setUint16(10, time, true)
    local.setUint16(12, date, true)
    local.setUint32(14, crc, true)
    local.setUint32(18, csize, true)
    local.setUint32(22, usize, true)
    local.setUint16(26, name.length, true)
    local.setUint16(28, 0, true)
    parts.push(local.buffer, name as Uint8Array<ArrayBuffer>, body as BlobPart)
    const cd = new DataView(new ArrayBuffer(46))
    cd.setUint32(0, 0x02014b50, true)
    cd.setUint16(4, 20, true)
    cd.setUint16(6, 20, true)
    cd.setUint16(8, 0x0800, true)
    cd.setUint16(10, method, true)
    cd.setUint16(12, time, true)
    cd.setUint16(14, date, true)
    cd.setUint32(16, crc, true)
    cd.setUint32(20, csize, true)
    cd.setUint32(24, usize, true)
    cd.setUint16(28, name.length, true)
    cd.setUint32(42, offset, true)
    central.push(new Uint8Array(cd.buffer), name)
    offset += 30 + name.length + csize
  }
  const cdSize = central.reduce((s, c) => s + c.length, 0)
  const eocd = new DataView(new ArrayBuffer(22))
  eocd.setUint32(0, 0x06054b50, true)
  eocd.setUint16(8, entries.length, true)
  eocd.setUint16(10, entries.length, true)
  eocd.setUint32(12, cdSize, true)
  eocd.setUint32(16, offset, true)
  return new Blob([...parts, ...(central as Uint8Array<ArrayBuffer>[]), eocd.buffer], { type: 'application/zip' })
}

// ── reader ────────────────────────────────────────────────────────────────

export interface ZipEntry {
  name: string
  method: 0 | 8
  crc: number
  compressedSize: number
  size: number
  /** Raw (possibly deflated) bytes of the entry, as a slice of the archive. */
  raw: Blob
}

async function bytes(blob: Blob, start: number, end: number): Promise<DataView> {
  return new DataView(await blob.slice(start, end).arrayBuffer())
}

/** List the entries of a ZIP after checking every structural limit. Reads only the directory. */
export async function readZip(file: Blob, limits: ZipLimits = DEFAULT_LIMITS): Promise<Map<string, ZipEntry>> {
  if (file.size > limits.maxArchiveBytes) throw new ZipError('Project file is too large', 'too-large')
  if (file.size < 22) throw new ZipError('Not a ZIP file', 'not-zip')
  const tailStart = Math.max(0, file.size - (22 + 0xffff))
  const tail = await bytes(file, tailStart, file.size)
  let eocd = -1
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === 0x06054b50 && i + 22 + tail.getUint16(i + 20, true) === tail.byteLength) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new ZipError('Not a ZIP file', 'not-zip')
  const disk = tail.getUint16(eocd + 4, true)
  const cdDisk = tail.getUint16(eocd + 6, true)
  const count = tail.getUint16(eocd + 10, true)
  const cdSize = tail.getUint32(eocd + 12, true)
  const cdOffset = tail.getUint32(eocd + 16, true)
  const eocdAbs = tailStart + eocd
  if (disk !== 0 || cdDisk !== 0 || tail.getUint16(eocd + 8, true) !== count) throw new ZipError('Multi-part ZIP files are not supported', 'unsupported')
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw new ZipError('ZIP64 is not supported', 'unsupported')
  if (count > limits.maxEntries) throw new ZipError('Too many files in the project', 'too-many')
  if (cdOffset + cdSize > eocdAbs || cdSize > 64 * 1024 * 1024) throw new ZipError('Corrupt ZIP directory', 'corrupt')
  const cd = await bytes(file, cdOffset, cdOffset + cdSize)
  const out = new Map<string, ZipEntry>()
  const dec = new TextDecoder('utf-8', { fatal: true })
  const ranges: [number, number][] = []
  let total = 0
  let p = 0
  for (let i = 0; i < count; i++) {
    if (p + 46 > cd.byteLength || cd.getUint32(p, true) !== 0x02014b50) throw new ZipError('Corrupt ZIP directory', 'corrupt')
    const flags = cd.getUint16(p + 8, true)
    const method = cd.getUint16(p + 10, true)
    const crc = cd.getUint32(p + 16, true)
    const csize = cd.getUint32(p + 20, true)
    const usize = cd.getUint32(p + 24, true)
    const nlen = cd.getUint16(p + 28, true)
    const xlen = cd.getUint16(p + 30, true)
    const clen = cd.getUint16(p + 32, true)
    const local = cd.getUint32(p + 42, true)
    if (p + 46 + nlen + xlen + clen > cd.byteLength) throw new ZipError('Corrupt ZIP directory', 'corrupt')
    let name: string
    try {
      name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nlen))
    } catch {
      throw new ZipError('Bad file name encoding', 'unsafe-name')
    }
    p += 46 + nlen + xlen + clen
    if (name.endsWith('/') && csize === 0 && usize === 0) continue // directory marker
    if (!isSafeEntryName(name)) throw new ZipError(`Unsafe path in project file: ${JSON.stringify(name.slice(0, 80))}`, 'unsafe-name')
    if (out.has(name)) throw new ZipError(`Duplicate entry: ${name}`, 'corrupt')
    if (flags & 0x0001) throw new ZipError('Encrypted ZIP entries are not supported', 'unsupported')
    if (method !== 0 && method !== 8) throw new ZipError(`Unsupported compression in ${name}`, 'unsupported')
    if (csize === 0xffffffff || usize === 0xffffffff || local === 0xffffffff) throw new ZipError('ZIP64 is not supported', 'unsupported')
    if (usize > limits.maxEntryBytes) throw new ZipError(`${name} is too large`, 'too-large')
    if (method === 0 && csize !== usize) throw new ZipError(`Corrupt entry ${name}`, 'corrupt')
    if (method === 8 && usize > 1024 * 1024 && usize / Math.max(1, csize) > limits.maxRatio) throw new ZipError(`${name} looks like a ZIP bomb`, 'bomb')
    total += usize
    if (total > limits.maxTotalBytes) throw new ZipError('Project contents are too large', 'too-large')
    // Local header: same name, and the data must sit before the central directory.
    const lh = await bytes(file, local, Math.min(file.size, local + 30 + 0xffff * 2))
    if (lh.byteLength < 30 || lh.getUint32(0, true) !== 0x04034b50) throw new ZipError(`Corrupt entry ${name}`, 'corrupt')
    const lnlen = lh.getUint16(26, true)
    const lxlen = lh.getUint16(28, true)
    if (30 + lnlen > lh.byteLength) throw new ZipError(`Corrupt entry ${name}`, 'corrupt')
    const lname = new Uint8Array(lh.buffer, lh.byteOffset + 30, lnlen)
    const cname = new TextEncoder().encode(name)
    if (lname.length !== cname.length || lname.some((b, k) => b !== cname[k])) throw new ZipError(`Entry name mismatch for ${name}`, 'corrupt')
    const start = local + 30 + lnlen + lxlen
    const end = start + csize
    if (end > cdOffset) throw new ZipError(`Corrupt entry ${name}`, 'corrupt')
    ranges.push([local, end])
    out.set(name, { name, method: method as 0 | 8, crc, compressedSize: csize, size: usize, raw: file.slice(start, end) })
  }
  ranges.sort((a, b) => a[0] - b[0])
  for (let i = 1; i < ranges.length; i++) if (ranges[i][0] < ranges[i - 1][1]) throw new ZipError('Overlapping ZIP entries', 'bomb')
  return out
}

/** Inflate (if needed) and CRC-check an entry, refusing to produce more than `max` bytes. */
export async function entryBytes(e: ZipEntry, max: number): Promise<Uint8Array> {
  if (e.size > max) throw new ZipError(`${e.name} is too large`, 'too-large')
  const raw = new Uint8Array(await e.raw.arrayBuffer())
  let data: Uint8Array
  if (e.method === 0) data = raw
  else {
    data = new Uint8Array(e.size)
    let at = 0
    let overflow = false
    const inf = new Inflate((chunk) => {
      if (overflow) return
      if (at + chunk.length > e.size) {
        overflow = true
        return
      }
      data.set(chunk, at)
      at += chunk.length
    })
    try {
      inf.push(raw, true)
    } catch {
      throw new ZipError(`Corrupt data in ${e.name}`, 'corrupt')
    }
    if (overflow) throw new ZipError(`${e.name} inflates past its declared size`, 'bomb')
    if (at !== e.size) throw new ZipError(`Corrupt data in ${e.name}`, 'corrupt')
  }
  if (crc32(data) !== e.crc) throw new ZipError(`Checksum mismatch in ${e.name}`, 'corrupt')
  return data
}

/** An entry as a Blob. Stored entries stay a zero-copy slice of the archive (CRC streamed). */
export async function entryBlob(e: ZipEntry, max: number, type = ''): Promise<Blob> {
  if (e.size > max) throw new ZipError(`${e.name} is too large`, 'too-large')
  if (e.method === 0) {
    if ((await crc32Blob(e.raw)) !== e.crc) throw new ZipError(`Checksum mismatch in ${e.name}`, 'corrupt')
    return e.raw.slice(0, e.size, type)
  }
  return new Blob([(await entryBytes(e, max)) as Uint8Array<ArrayBuffer>], { type })
}
