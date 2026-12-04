import { connect } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { runCli } from '../src/cli'
import { decodeFrame, encodeFrame, originAllowed, startLiveRelay, type LiveRelay } from '../src/live'

const message = (seq: number, text = 'hello') =>
  JSON.stringify({
    app: 'opencaptions-live',
    v: 1,
    type: 'captions',
    room: 'main',
    seq,
    styleId: 'hormozi',
    language: 'en',
    words: [{ text, start: -0.4, end: -0.1, final: true }],
    translation: null,
    positionY: 0.7,
    scale: 1,
    latencyMs: 600,
  })

function open(port: number): Promise<WebSocket> {
  // Node's WebSocket client (Node 22+) sends no Origin; browsers always do (checked below with a raw socket).
  const ws = new WebSocket(`ws://127.0.0.1:${port}/`)
  return new Promise((resolve, reject) => {
    ws.onopen = () => resolve(ws)
    ws.onerror = () => reject(new Error('connect failed'))
  })
}

const next = (ws: WebSocket) => new Promise<string>((resolve) => (ws.onmessage = (e) => resolve(String(e.data))))

let relay: LiveRelay | null = null
afterEach(async () => {
  await relay?.close()
  relay = null
})

describe('opencaptions live relay', () => {
  it('relays valid live messages to every other client and drops junk', async () => {
    relay = await startLiveRelay({ port: 0 })
    const a = await open(relay.port)
    const b = await open(relay.port)
    const c = await open(relay.port)
    await expect.poll(() => relay!.clientCount()).toBe(3)
    const gotB = next(b)
    const gotC = next(c)
    a.send('{"app":"something-else"}') // ignored
    a.send('not json') // ignored
    a.send(message(1))
    expect(JSON.parse(await gotB).seq).toBe(1)
    expect(JSON.parse(await gotC).seq).toBe(1)
    // The sender does not get its own message back.
    let echoed = false
    c.onmessage = () => (echoed = true)
    const gotA = next(a)
    const gotB2 = next(b)
    c.send(message(2, 'again'))
    expect(JSON.parse(await gotA).words[0].text).toBe('again')
    expect(JSON.parse(await gotB2).seq).toBe(2)
    expect(echoed).toBe(false)
    for (const ws of [a, b, c]) ws.close()
  })

  it('refuses foreign browser origins and plain HTTP gets a hint', async () => {
    relay = await startLiveRelay({ port: 0, allowOrigins: ['https://mirror.example'] })
    expect(originAllowed('https://aniruddhaadak80.github.io')).toBe(true)
    expect(originAllowed('http://localhost:5173')).toBe(true)
    expect(originAllowed('https://evil.example')).toBe(false)
    expect(originAllowed('https://mirror.example', ['https://mirror.example'])).toBe(true)
    const status = await new Promise<string>((resolve) => {
      const s = connect(relay!.port, '127.0.0.1', () =>
        s.write(
          'GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\nOrigin: https://evil.example\r\n\r\n',
        ),
      )
      s.on('data', (d) => {
        resolve(d.toString().split('\r\n')[0])
        s.destroy()
      })
    })
    expect(status).toBe('HTTP/1.1 403 Forbidden')
    const res = await fetch(`http://127.0.0.1:${relay.port}/`)
    expect(await res.text()).toContain('OpenCaptions live relay')
  })

  it('encodes and decodes frames, rejecting unmasked and oversized ones', () => {
    const payload = Buffer.from('hi there')
    const mask = Buffer.from([1, 2, 3, 4])
    const masked = Buffer.from(payload.map((b, i) => b ^ mask[i & 3]))
    const frame = Buffer.concat([Buffer.from([0x81, 0x80 | payload.length]), mask, masked])
    const r = decodeFrame(frame)
    expect(r && 'frame' in r && r.frame.payload.toString()).toBe('hi there')
    expect(decodeFrame(frame.subarray(0, 5))).toBeNull()
    expect(decodeFrame(encodeFrame(1, payload))).toEqual({ error: 1002 })
    const big = Buffer.from([0x81, 0x80 | 127, 0, 0, 0, 0, 0, 1, 0, 0])
    expect(decodeFrame(big, 1024)).toEqual({ error: 1009 })
    expect(encodeFrame(1, Buffer.alloc(300)).subarray(0, 4)).toEqual(Buffer.from([0x81, 126, 1, 44]))
  })

  it('`opencaptions live` starts the relay and prints the URLs', async () => {
    const out: string[] = []
    const code = await runCli(['live', '--port', '0', '--json'], {
      stdout: (s) => out.push(s),
      stderr: () => undefined,
      onRelay: (r) => (relay = r),
    })
    expect(code).toBe(-1)
    const info = JSON.parse(out.join(''))
    expect(info.relay).toBe(`ws://127.0.0.1:${relay!.port}`)
    expect(info.overlay).toBe(`https://aniruddhaadak80.github.io/OpenCaptions/live/overlay/?ws=${relay!.port}`)
    expect(info.control).toContain('/live/?ws=')
    const bad = await runCli(['live', '--port', 'abc'], { stdout: () => undefined, stderr: () => undefined })
    expect(bad).toBe(2)
    const badOrigin = await runCli(['live', '--allow-origin', 'not a url'], { stdout: () => undefined, stderr: () => undefined })
    expect(badOrigin).toBe(2)
  })
})
