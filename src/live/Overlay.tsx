import { useEffect, useMemo, useState } from 'react'
import '../captions/fonts'
import { getPreset } from '../captions/presets'
import { useT } from '../i18n'
import { channelTransport, RelaySocket, type Transport } from './broadcast'
import { LiveCanvas } from './LiveCanvas'
import { parseOverlayParams } from './params'
import { fromWire, type LiveCaptionsMessage, type LiveMessage } from './protocol'

const clock = () => performance.now() / 1000

interface Received {
  msg: LiveCaptionsMessage
  words: ReturnType<typeof fromWire>
}

function useViewport(): { w: number; h: number } {
  const read = () => ({ w: Math.max(1, Math.round(innerWidth * devicePixelRatio)), h: Math.max(1, Math.round(innerHeight * devicePixelRatio)) })
  const [size, setSize] = useState(read)
  useEffect(() => {
    const on = () => setSize(read())
    addEventListener('resize', on)
    return () => removeEventListener('resize', on)
  }, [])
  return size
}

/**
 * The caption overlay (live/overlay/): only the captions, full window, on a transparent
 * background for an OBS Browser Source. It follows the control tab over a BroadcastChannel and,
 * with ?ws=PORT, the local relay. URL parameters fix the style, translation language, position,
 * size and background (src/live/params.ts).
 */
export function Overlay() {
  const t = useT()
  const params = useMemo(() => parseOverlayParams(location.search), [])
  const [rx, setRx] = useState<Received | null>(null)
  const size = useViewport()

  useEffect(() => {
    const root = document.documentElement
    root.dataset.overlay = params.bg
    return () => {
      delete root.dataset.overlay
    }
  }, [params.bg])

  useEffect(() => {
    const onMessage = (m: LiveMessage) => {
      if (m.type === 'clear') setRx(null)
      else setRx({ msg: m, words: fromWire(m.words, clock()) })
    }
    const transports: Transport[] = []
    const ch = channelTransport(params.room, onMessage)
    if (ch) transports.push(ch)
    if (params.ws) transports.push(new RelaySocket(params.ws, params.room, () => undefined, onMessage, undefined, params.token))
    return () => transports.forEach((x) => x.close())
  }, [params.room, params.ws, params.token])

  const msg = rx?.msg
  const style = getPreset(params.style ?? msg?.styleId ?? '')
  const translation =
    params.show !== 'original' && msg?.translation && (!params.lang || msg.translation.language === params.lang) ? msg.translation : null
  const words = params.show === 'translation' ? [] : (rx?.words ?? [])
  const text = words.map((w) => w.text).join(' ')

  return (
    <div className="fixed inset-0" data-testid="live-overlay" data-seq={msg?.seq ?? 0} data-style={style.id}>
      <LiveCanvas
        words={words}
        style={style}
        language={msg?.language ?? ''}
        translation={translation}
        positionY={params.pos ?? msg?.positionY ?? 0.72}
        scale={params.scale ?? msg?.scale ?? 1}
        width={size.w}
        height={size.h}
        background={params.bg}
        now={clock}
        className="block size-full"
        label={t('live.overlay.label')}
      />
      {/* The same text for screen readers (and tests); the canvas is what OBS shows. */}
      <p className="sr-only" aria-live="polite" data-testid="live-overlay-text">
        {text}
        {translation ? ` / ${translation.text}` : ''}
      </p>
    </div>
  )
}
