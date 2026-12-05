/**
 * Offscreen document: turns the tab-capture stream id into audio, keeps the tab audible (capturing
 * a tab mutes it otherwise), and runs the live Whisper loop. It can only talk to the background.
 */
import { parseOffscreenMessage, type FromOffscreenMessage } from '../shared/messages'
import type { ExtensionSettings } from '../shared/settings'
import { Engine } from './engine'
import { LiveSession } from './session'

interface Running {
  stream: MediaStream
  ctx: AudioContext
  engine: Engine
  session: LiveSession
}

let running: Running | null = null

function send(msg: FromOffscreenMessage): void {
  void chrome.runtime.sendMessage(msg).catch(() => undefined)
}

async function startCapture(streamId: string, settings: ExtensionSettings): Promise<void> {
  stopCapture()
  let stream: MediaStream
  try {
    // Chrome's tab-capture constraints are not in the standard MediaTrackConstraints type.
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } } as unknown as MediaTrackConstraints,
      video: false,
    })
  } catch {
    send({ to: 'background', type: 'status', status: { state: 'error', error: 'errCapture' } })
    return
  }
  const ctx = new AudioContext()
  const source = ctx.createMediaStreamSource(stream)
  source.connect(ctx.destination) // keep playing the tab's sound to the user
  await ctx.audioWorklet.addModule(chrome.runtime.getURL('capture-worklet.js'))
  const tap = new AudioWorkletNode(ctx, 'oc-capture', { numberOfInputs: 1, numberOfOutputs: 0 })
  source.connect(tap)

  const engine = new Engine()
  const session = new LiveSession(
    engine,
    {
      words: (words, captureNowSec, language) => send({ to: 'background', type: 'words', words, captureNowSec, language }),
      status: (status) => send({ to: 'background', type: 'status', status }),
    },
    ctx.sampleRate,
    { model: settings.model, language: settings.language },
  )
  tap.port.onmessage = (e: MessageEvent) => {
    // The worklet is our own file in this document; still only accept plain PCM blocks.
    if (e.data instanceof Float32Array && e.data.length <= 48000) session.push(e.data)
  }
  for (const track of stream.getAudioTracks()) {
    track.addEventListener('ended', () => {
      // The tab closed or capture was revoked.
      stopCapture()
      send({ to: 'background', type: 'status', status: { state: 'idle' } })
    })
  }
  running = { stream, ctx, engine, session }
  void session.start()
}

function stopCapture(): void {
  if (!running) return
  const r = running
  running = null
  r.session.stop()
  for (const t of r.stream.getTracks()) t.stop()
  void r.ctx.close().catch(() => undefined)
  // Let the last window finish before freeing the model.
  void r.session.idle.finally(() => r.engine.dispose())
}

chrome.runtime.onMessage.addListener((raw, sender) => {
  if (sender.id !== chrome.runtime.id) return false
  const msg = parseOffscreenMessage(raw)
  if (!msg) return false
  if (msg.type === 'capture-start') void startCapture(msg.streamId, msg.settings)
  else stopCapture()
  return false
})
