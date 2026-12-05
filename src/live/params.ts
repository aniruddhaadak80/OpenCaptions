/**
 * Query parameters of the caption overlay (live/overlay/) and the control page (live/). Every
 * value is validated; anything unknown falls back to a default, so a hand-edited OBS URL can
 * never break the page.
 */
import { PRESETS } from '../captions/presets'
import { DEFAULT_ROOM, isValidRoom } from './protocol'

export type OverlayShow = 'both' | 'original' | 'translation'
export type OverlayBackground = 'transparent' | 'green' | 'black'

export interface OverlayParams {
  /** Fixed style id, or null to follow the control tab. */
  style: string | null
  /** Translation language to show, or null to show whatever the control tab sends. */
  lang: string | null
  room: string
  /** Local relay port (`npx opencaptions live`), or null for BroadcastChannel only. */
  ws: number | null
  show: OverlayShow
  bg: OverlayBackground
  /** Overrides of the control tab's position / size, or null to follow it. */
  pos: number | null
  scale: number | null
  /** Access token of a relay started with `--token` (or on a non-loopback host), else null. */
  token: string | null
}

export const DEFAULT_WS_PORT = 7878
const STYLE_IDS = new Set(PRESETS.map((p) => p.id))
const LANG_RE = /^[a-z]{2,3}$/
const TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/

/** A relay access token from a URL, or null when absent or malformed. */
export function parseRelayToken(v: string | null): string | null {
  return v != null && TOKEN_RE.test(v) ? v : null
}

function num(v: string | null, lo: number, hi: number): number | null {
  if (v == null || v.trim() === '') return null
  const n = Number(v)
  return Number.isFinite(n) && n >= lo && n <= hi ? n : null
}

export function parsePort(v: string | null): number | null {
  const n = num(v, 1024, 65535)
  return n != null && Number.isInteger(n) ? n : null
}

export function parseOverlayParams(search: string): OverlayParams {
  const q = new URLSearchParams(search)
  const style = q.get('style')
  const lang = q.get('lang')?.toLowerCase() ?? null
  const room = q.get('room')
  const show = q.get('show')
  const bg = q.get('bg')
  return {
    style: style && STYLE_IDS.has(style) ? style : null,
    lang: lang && LANG_RE.test(lang) ? lang : null,
    room: isValidRoom(room) ? room : DEFAULT_ROOM,
    ws: parsePort(q.get('ws')),
    show: show === 'original' || show === 'translation' ? show : 'both',
    bg: bg === 'green' || bg === 'black' ? bg : 'transparent',
    pos: num(q.get('pos'), 0, 1),
    scale: num(q.get('scale'), 0.3, 3),
    token: parseRelayToken(q.get('token')),
  }
}

/** Overlay URL for OBS or a pop-out window. `liveHref` is the absolute URL of the live/ page. */
export function overlayUrl(liveHref: string, p: Partial<OverlayParams>): string {
  const u = new URL('overlay/', liveHref.endsWith('/') ? liveHref : `${liveHref}/`)
  if (p.style) u.searchParams.set('style', p.style)
  if (p.lang) u.searchParams.set('lang', p.lang)
  if (p.room && p.room !== DEFAULT_ROOM) u.searchParams.set('room', p.room)
  if (p.ws) u.searchParams.set('ws', String(p.ws))
  if (p.show && p.show !== 'both') u.searchParams.set('show', p.show)
  if (p.bg && p.bg !== 'transparent') u.searchParams.set('bg', p.bg)
  if (p.pos != null) u.searchParams.set('pos', String(p.pos))
  if (p.scale != null) u.searchParams.set('scale', String(p.scale))
  if (p.ws && p.token) u.searchParams.set('token', p.token)
  return u.href
}

/** Whether a pathname (below the site base) is the overlay page. */
export function isOverlayPath(pathname: string, base: string): boolean {
  const b = base.endsWith('/') ? base : `${base}/`
  if (!pathname.startsWith(b)) return false
  return /^live\/overlay\/?(index\.html)?$/.test(pathname.slice(b.length))
}
