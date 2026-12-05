/**
 * Getting captions from the control tab to overlays: a BroadcastChannel for windows of this
 * browser, and an optional WebSocket to the local relay (`npx opencaptions live`) for OBS.
 * Incoming data is parsed with parseLiveMessage; nothing else is ever acted on.
 */
import type { DisplayWord } from './display'
import { channelName, LIVE_APP, LIVE_VERSION, parseLiveMessage, toWire, type LiveMessage } from './protocol'

export type RelayStatus = 'off' | 'connecting' | 'connected' | 'error'

export interface Transport {
  send(json: string): void
  close(): void
}

type Listener = (m: LiveMessage) => void

export function channelTransport(room: string, onMessage?: Listener): Transport | null {
  if (typeof BroadcastChannel === 'undefined') return null
  const ch = new BroadcastChannel(channelName(room))
  if (onMessage)
    ch.onmessage = (e: MessageEvent<unknown>) => {
      const m = parseLiveMessage(e.data)
      if (m && m.room === room) onMessage(m)
    }
  return { send: (json) => ch.postMessage(json), close: () => ch.close() }
}

/** Reconnecting WebSocket to the local relay on 127.0.0.1:port. */
export class RelaySocket implements Transport {
  private ws: WebSocket | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private closed = false
  private backoff = 500

  constructor(
    readonly port: number,
    private readonly room: string,
    private readonly onStatus: (s: RelayStatus) => void,
    private readonly onMessage?: Listener,
    private readonly host = '127.0.0.1',
    private readonly token: string | null = null,
  ) {
    this.connect()
  }

  private connect(): void {
    if (this.closed) return
    this.onStatus('connecting')
    let ws: WebSocket
    try {
      ws = new WebSocket(`ws://${this.host}:${this.port}/${this.token ? `?token=${encodeURIComponent(this.token)}` : ''}`)
    } catch {
      this.onStatus('error')
      return
    }
    this.ws = ws
    ws.onopen = () => {
      this.backoff = 500
      this.onStatus('connected')
    }
    ws.onmessage = (e: MessageEvent<unknown>) => {
      if (!this.onMessage || typeof e.data !== 'string') return
      const m = parseLiveMessage(e.data)
      if (m && m.room === this.room) this.onMessage(m)
    }
    ws.onclose = () => {
      this.ws = null
      if (this.closed) return
      this.onStatus('error')
      this.timer = setTimeout(() => this.connect(), this.backoff)
      this.backoff = Math.min(8000, this.backoff * 2)
    }
  }

  send(json: string): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(json)
  }

  close(): void {
    this.closed = true
    if (this.timer) clearTimeout(this.timer)
    this.ws?.close()
    this.ws = null
    this.onStatus('off')
  }
}

export interface PublishSettings {
  styleId: string
  positionY: number
  scale: number
}

export interface Publishable {
  words: readonly DisplayWord[]
  language: string
  translation: { text: string; language: string } | null
  latencyMs: number | null
}

/** Sends the caption state to every transport, at most `maxHz` times a second. */
export class Broadcaster {
  private seq = 0
  private lastSent = -Infinity
  private pending: (() => void) | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private lastJson = ''

  constructor(
    readonly room: string,
    private readonly transports: Transport[],
    private readonly now: () => number = () => performance.now() / 1000,
    private readonly maxHz = 12,
  ) {}

  publish(state: Publishable, settings: PublishSettings): void {
    const send = () => {
      const now = this.now()
      const words = state.words.filter((w) => w.end > now - 4)
      const body = {
        styleId: settings.styleId,
        language: state.language,
        words: toWire(words, now),
        translation: state.translation,
        positionY: settings.positionY,
        scale: settings.scale,
        latencyMs: state.latencyMs,
      }
      // Unchanged content is re-sent only once a second (for overlays that join late).
      const key = JSON.stringify([words.map((w) => [w.text, w.start, w.end, w.final]), body.translation, settings, body.latencyMs, body.language])
      if (key === this.lastJson && now - this.lastSent < 1) return
      this.seq++
      this.lastJson = key
      const json = JSON.stringify({ app: LIVE_APP, v: LIVE_VERSION, type: 'captions', room: this.room, seq: this.seq, ...body })
      this.lastSent = now
      for (const t of this.transports) t.send(json)
    }
    const wait = 1 / this.maxHz - (this.now() - this.lastSent)
    if (wait <= 0) send()
    else {
      this.pending = send
      if (!this.timer)
        this.timer = setTimeout(() => {
          this.timer = null
          const p = this.pending
          this.pending = null
          p?.()
        }, wait * 1000)
    }
  }

  clear(): void {
    this.seq++
    this.lastJson = ''
    const json = JSON.stringify({ app: LIVE_APP, v: LIVE_VERSION, type: 'clear', room: this.room, seq: this.seq })
    for (const t of this.transports) t.send(json)
  }

  close(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    for (const t of this.transports) t.close()
  }
}
