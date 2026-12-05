/**
 * `opencaptions live`: a tiny local WebSocket relay between the live-captions control page and
 * caption overlays in other browsers, chiefly OBS (its Browser Source cannot hear a
 * BroadcastChannel from your normal browser). No dependencies: just enough of RFC 6455 for
 * small text messages.
 *
 * Safety: binds to 127.0.0.1 by default; browser connections must come from an allowed origin
 * (the public site and localhost by default); an access token is required whenever the relay
 * listens beyond loopback (and on request with --token); at most MAX_CLIENTS connections; only
 * well-formed OpenCaptions live messages up to 64 KiB are relayed, to every other client, and
 * nothing is stored.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'
import { parseLiveMessage } from '../../../src/live/protocol'

export const SITE_ORIGIN = 'https://aniruddhaadak80.github.io'
export const LIVE_PAGE_URL = 'https://aniruddhaadak80.github.io/OpenCaptions/live/'
export const DEFAULT_RELAY_PORT = 7878
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
export const MAX_MESSAGE_BYTES = 64 * 1024
/** Connection cap: a control page plus a handful of overlays is the real-world maximum. */
export const MAX_CLIENTS = 32
/** Tokens are URL-safe so they survive copy-paste into OBS: 16-128 of [A-Za-z0-9_-]. */
export const TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/

export interface RelayOptions {
  port?: number
  host?: string
  /** Extra allowed browser origins (exact, e.g. https://my-mirror.example). */
  allowOrigins?: readonly string[]
  /**
   * Access token clients must send as `?token=` in the WebSocket URL. Required (one is generated
   * when omitted) whenever `host` is not a loopback address; on loopback none is required unless given.
   */
  token?: string | null
  log?: (line: string) => void
}

/** Whether a listen address only accepts connections from this machine. */
export function isLoopbackHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase()
  return h === 'localhost' || h === '::1' || /^127(\.\d{1,3}){3}$/.test(h)
}

/** A fresh random relay token (128 bits, base64url). */
export function generateToken(): string {
  return randomBytes(16).toString('base64url')
}

/** Constant-time check of the `token` query parameter of an upgrade request URL. */
export function tokenMatches(reqUrl: string | undefined, token: string | null): boolean {
  if (token == null) return true
  let got: string | null = null
  try {
    got = new URL(reqUrl ?? '/', 'http://relay.invalid').searchParams.get('token')
  } catch {
    return false
  }
  if (got == null) return false
  const a = Buffer.from(got)
  const b = Buffer.from(token)
  return a.length === b.length && timingSafeEqual(a, b)
}

export interface LiveRelay {
  readonly port: number
  readonly host: string
  /** Token clients must present (null when none is required). */
  readonly token: string | null
  clientCount(): number
  close(): Promise<void>
}

/** Whether a browser Origin header may connect. Non-browser clients send none. */
export function originAllowed(origin: string | undefined, extra: readonly string[] = []): boolean {
  if (origin == null || origin === '') return true
  if (origin === SITE_ORIGIN || extra.includes(origin)) return true
  try {
    const u = new URL(origin)
    return (u.protocol === 'http:' || u.protocol === 'https:') && (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]')
  } catch {
    return false
  }
}

/** One server→client frame (unmasked). */
export function encodeFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length
  const head = len < 126 ? Buffer.alloc(2) : len < 65536 ? Buffer.alloc(4) : Buffer.alloc(10)
  head[0] = 0x80 | opcode
  if (len < 126) head[1] = len
  else if (len < 65536) {
    head[1] = 126
    head.writeUInt16BE(len, 2)
  } else {
    head[1] = 127
    head.writeBigUInt64BE(BigInt(len), 2)
  }
  return Buffer.concat([head, payload])
}

export interface Frame {
  fin: boolean
  opcode: number
  payload: Buffer
}

/** Parse one client frame from the front of `buf`: the frame and bytes used, null for "need more", or an error. */
export function decodeFrame(buf: Buffer, maxBytes = MAX_MESSAGE_BYTES): { frame: Frame; used: number } | null | { error: 1002 | 1009 } {
  if (buf.length < 2) return null
  const fin = (buf[0] & 0x80) !== 0
  if (buf[0] & 0x70) return { error: 1002 } // reserved bits: no extensions were negotiated
  const opcode = buf[0] & 0x0f
  const masked = (buf[1] & 0x80) !== 0
  if (!masked) return { error: 1002 } // clients must mask
  let len = buf[1] & 0x7f
  let at = 2
  if (len === 126) {
    if (buf.length < 4) return null
    len = buf.readUInt16BE(2)
    at = 4
  } else if (len === 127) {
    if (buf.length < 10) return null
    const big = buf.readBigUInt64BE(2)
    if (big > BigInt(maxBytes)) return { error: 1009 }
    len = Number(big)
    at = 10
  }
  if (len > maxBytes) return { error: 1009 }
  if (buf.length < at + 4 + len) return null
  const mask = buf.subarray(at, at + 4)
  const payload = Buffer.alloc(len)
  for (let i = 0; i < len; i++) payload[i] = buf[at + 4 + i] ^ mask[i & 3]
  return { frame: { fin, opcode, payload }, used: at + 4 + len }
}

interface Client {
  socket: Duplex
  buf: Buffer
}

function closeFrame(code: number): Buffer {
  const b = Buffer.alloc(2)
  b.writeUInt16BE(code, 0)
  return encodeFrame(0x8, b)
}

export function startLiveRelay(opts: RelayOptions = {}): Promise<LiveRelay> {
  const host = opts.host ?? '127.0.0.1'
  const log = opts.log ?? (() => undefined)
  const clients = new Set<Client>()
  if (opts.token != null && !TOKEN_RE.test(opts.token)) return Promise.reject(new Error('Relay token must be 16-128 characters of A-Z, a-z, 0-9, _ or -'))
  // Beyond loopback anyone on the network could connect without an Origin header: always demand a token.
  const token = opts.token ?? (isLoopbackHost(host) ? null : generateToken())

  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff' })
    res.end(`OpenCaptions live relay. Open ${LIVE_PAGE_URL} and turn on "Send to OBS".\n`)
  })

  const drop = (c: Client, code?: number) => {
    if (!clients.delete(c)) return
    try {
      if (code) c.socket.end(closeFrame(code))
      else c.socket.end()
    } catch {
      /* already gone */
    }
    log(`overlay disconnected (${clients.size} connected)`)
  }

  const onData = (c: Client, chunk: Buffer) => {
    c.buf = c.buf.length ? Buffer.concat([c.buf, chunk]) : chunk
    if (c.buf.length > MAX_MESSAGE_BYTES + 14) return drop(c, 1009)
    for (;;) {
      const r = decodeFrame(c.buf)
      if (r == null) return
      if ('error' in r) return drop(c, r.error)
      c.buf = c.buf.subarray(r.used)
      const { fin, opcode, payload } = r.frame
      // Control frames are at most 125 bytes and never fragmented (RFC 6455 §5.5).
      if (opcode >= 0x8 && (payload.length > 125 || !fin)) return drop(c, 1002)
      if (opcode === 0x8) return drop(c, 1000)
      if (opcode === 0x9) {
        c.socket.write(encodeFrame(0xa, payload))
        continue
      }
      if (opcode === 0xa) continue
      // Only whole text messages: OpenCaptions never fragments or sends binary.
      if (opcode !== 0x1 || !fin) return drop(c, 1003)
      const text = payload.toString('utf8')
      if (!parseLiveMessage(text)) continue
      const out = encodeFrame(0x1, payload)
      for (const other of clients) if (other !== c) other.socket.write(out)
    }
  }

  server.on('upgrade', (req: IncomingMessage, socket: Duplex) => {
    const key = req.headers['sec-websocket-key']
    const origin = req.headers.origin
    if (req.headers.upgrade?.toLowerCase() !== 'websocket' || typeof key !== 'string' || req.headers['sec-websocket-version'] !== '13') {
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n')
      return
    }
    if (!originAllowed(origin, opts.allowOrigins)) {
      log(`refused a connection from ${origin}`)
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      return
    }
    if (!tokenMatches(req.url, token)) {
      log('refused a connection without the relay token')
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
      return
    }
    if (clients.size >= MAX_CLIENTS) {
      log(`refused a connection: ${MAX_CLIENTS} clients already connected`)
      socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n')
      return
    }
    const accept = createHash('sha1').update(key + GUID).digest('base64')
    socket.write(['HTTP/1.1 101 Switching Protocols', 'Upgrade: websocket', 'Connection: Upgrade', `Sec-WebSocket-Accept: ${accept}`, '', ''].join('\r\n'))
    const c: Client = { socket, buf: Buffer.alloc(0) }
    clients.add(c)
    log(`client connected${origin ? ` from ${origin}` : ''} (${clients.size} connected)`)
    socket.on('data', (d: Buffer) => onData(c, d))
    socket.on('error', () => drop(c))
    socket.on('close', () => drop(c))
  })

  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(opts.port ?? DEFAULT_RELAY_PORT, host, () => {
      server.off('error', reject)
      const port = (server.address() as AddressInfo).port
      resolve({
        port,
        host,
        token,
        clientCount: () => clients.size,
        close: () =>
          new Promise<void>((done) => {
            for (const c of [...clients]) drop(c, 1001)
            server.close(() => done())
          }),
      })
    })
  })
}

/** URLs printed by `opencaptions live`. */
export function liveUrls(port: number, token: string | null = null): { control: string; overlay: string } {
  const t = token ? `&token=${encodeURIComponent(token)}` : ''
  return { control: `${LIVE_PAGE_URL}?ws=${port}${t}`, overlay: `${LIVE_PAGE_URL}overlay/?ws=${port}${t}` }
}
