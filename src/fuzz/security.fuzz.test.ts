/**
 * Property-based checks for every boundary where untrusted data enters (security audit,
 * docs/SECURITY_AUDIT.md): live-caption messages and overlay URLs, restored projects and brand
 * kits, imported transcripts with absurd numbers, download names, and the extension's messages.
 * Each parser must never throw anything but an Error, must never pollute Object.prototype, and
 * must only hand on bounded, well-formed values.
 */
import fc from 'fast-check'
import { afterEach, describe, expect, it } from 'vitest'
import { parseLiveMessage, MAX_WORDS as MAX_LIVE_WORDS } from '../live/protocol'
import { overlayUrl, parseOverlayParams, parseRelayToken } from '../live/params'
import { sanitizeStoredProject, sanitizeSummaries } from '../state/restore'
import { loadSavedBrand } from '../state/brand'
import { sanitizeBrand } from '../captions/brand-kits'
import { importTranscript, parseTimestamp } from '../captions/parse'
import { fromJSON } from '../engine'
import { safeFileName } from '../lib/media'
import { MAX_MEDIA_SEC } from '../lib/limits'
import { parseBackgroundMessage, parseContentMessage, parseOffscreenMessage } from '../../packages/extension/src/shared/messages'
import { sanitizeSettings } from '../../packages/extension/src/shared/settings'
import { NUM_RUNS, nastyString } from './arbitraries'
import { MAX_FIX_SEC, MAX_FIXES, sanitizeWordFixes } from '../wordfix/types'

const opts = { numRuns: NUM_RUNS }

/** Values an attacker controls: anything JSON can carry, plus prototype-pollution keys. */
const hostile = fc.oneof(
  fc.anything({ withNullPrototype: true, withObjectString: true, maxDepth: 3 }),
  fc.jsonValue({ maxDepth: 4 }),
  fc
    .record({ key: fc.constantFrom('__proto__', 'constructor', 'prototype'), value: fc.jsonValue({ maxDepth: 2 }) })
    .map(({ key, value }) => JSON.parse(`{"${key}": ${JSON.stringify(value)}, "polluted": true}`) as unknown),
)

function noPollution() {
  const probe = {} as Record<string, unknown>
  expect(probe.polluted).toBeUndefined()
  expect(Object.prototype.hasOwnProperty.call(Object.prototype, 'polluted')).toBe(false)
}

afterEach(noPollution)

describe('live caption messages (BroadcastChannel / relay)', () => {
  it('parseLiveMessage never throws and only returns bounded messages', () => {
    fc.assert(
      fc.property(fc.oneof(hostile, nastyString(200), hostile.map((v) => JSON.stringify(v) ?? '')), (v) => {
        const m = parseLiveMessage(v)
        if (!m) return
        expect(m.app).toBe('opencaptions-live')
        expect(m.room).toMatch(/^[a-z0-9-]{1,32}$/)
        if (m.type === 'captions') {
          expect(m.words.length).toBeLessThanOrEqual(MAX_LIVE_WORDS)
          for (const w of m.words) expect(Number.isFinite(w.start) && Number.isFinite(w.end)).toBe(true)
        }
      }),
      opts,
    )
  })

  it('overlay URL parameters are always validated, and round-trip', () => {
    fc.assert(
      fc.property(nastyString(120), fc.string({ maxLength: 40 }), (raw, token) => {
        const p = parseOverlayParams(`?${raw}`)
        expect(p.room).toMatch(/^[a-z0-9-]{1,32}$/)
        if (p.ws != null) expect(Number.isInteger(p.ws) && p.ws >= 1024 && p.ws <= 65535).toBe(true)
        if (p.pos != null) expect(p.pos >= 0 && p.pos <= 1).toBe(true)
        if (p.scale != null) expect(p.scale >= 0.3 && p.scale <= 3).toBe(true)
        const t = parseRelayToken(token)
        if (t != null) expect(t).toMatch(/^[A-Za-z0-9_-]{16,128}$/)
        const back = parseOverlayParams(new URL(overlayUrl('https://x.example/live/', { ...p, token: t })).search)
        expect(back.room).toBe(p.room)
        expect(back.ws).toBe(p.ws)
        expect(back.token).toBe(p.ws ? t : null)
      }),
      opts,
    )
  })
})

describe('storage restore (IndexedDB / localStorage)', () => {
  it('sanitizeStoredProject refuses non-projects and clamps everything it keeps', () => {
    fc.assert(
      fc.property(hostile, (v) => {
        const p = sanitizeStoredProject(v)
        if (p) expect(p.id).toMatch(/^[A-Za-z0-9_-]{1,64}$/)
      }),
      opts,
    )
    const words = fc.array(
      fc.record({ id: fc.string({ maxLength: 80 }), text: nastyString(30), start: fc.double(), end: fc.double(), speaker: fc.anything() }, { requiredKeys: [] }),
      { maxLength: 30 },
    )
    fc.assert(
      fc.property(words, hostile, fc.double(), (ws, meta, duration) => {
        const p = sanitizeStoredProject({ id: 'p1', name: 'x', words: ws, meta, media: { duration, width: duration, height: 1e12 }, brand: meta, reframe: meta })
        expect(p).not.toBeNull()
        for (const w of p!.words) {
          expect(w.start >= 0 && w.end >= w.start && w.end <= MAX_MEDIA_SEC).toBe(true)
          expect(typeof w.text).toBe('string')
        }
        expect(p!.media!.duration >= 0 && p!.media!.duration <= MAX_MEDIA_SEC).toBe(true)
        expect(p!.media!.height).toBeLessThanOrEqual(16384)
        expect(Object.getPrototypeOf(p!.meta)).toBe(Object.prototype)
      }),
      opts,
    )
  })

  it('a stored "__proto__" key stays an own key', () => {
    const raw = JSON.parse('{"id":"p1","words":[],"meta":{"__proto__":{"polluted":true}}}') as unknown
    const p = sanitizeStoredProject(raw)!
    expect(Object.getPrototypeOf(p.meta)).toBe(Object.prototype)
    expect((p.meta as Record<string, unknown>).polluted).toBeUndefined()
  })

  it('word fixes (patch audio that reaches the mix) are validated field by field', () => {
    const pcm = fc.oneof(nastyString(40), fc.constant('AAAA'), fc.uint8Array({ maxLength: 64 }).map((b) => btoa(String.fromCharCode(...b))))
    const fixLike = fc.record(
      {
        id: fc.oneof(fc.constantFrom('f1', '__proto__', '../x', ''), nastyString(10)),
        start: fc.oneof(fc.double(), fc.constantFrom(0, 1, -1, 1e12)),
        end: fc.oneof(fc.double(), fc.constantFrom(0.5, 1.5, 9)),
        voiceStart: fc.double(),
        voiceEnd: fc.double(),
        text: fc.oneof(nastyString(200), fc.integer()),
        original: nastyString(20),
        kind: fc.constantFrom('voice', 'beep', 'clone', 1),
        engine: fc.constantFrom('chatterbox', 'test', 'evil', undefined),
        pcm,
        sampleRate: fc.oneof(fc.integer(), fc.constantFrom(24000, 48000)),
        createdAt: fc.double(),
      },
      { requiredKeys: [] },
    )
    fc.assert(
      fc.property(fc.oneof(hostile, fc.array(fc.oneof(fixLike, hostile), { maxLength: 8 })), (v) => {
        const fixes = sanitizeWordFixes(v)
        expect(fixes.length).toBeLessThanOrEqual(MAX_FIXES)
        for (const f of fixes) {
          expect(f.id).toMatch(/^[A-Za-z0-9_-]{1,64}$/)
          expect(f.end > f.start && f.end - f.start <= MAX_FIX_SEC + 1e-6).toBe(true)
          expect(f.voiceStart >= f.start && f.voiceEnd <= f.end).toBe(true)
          expect(['voice', 'beep']).toContain(f.kind)
          expect(f.text.length).toBeLessThanOrEqual(120)
        }
        const p = sanitizeStoredProject({ id: 'p1', words: [], wordFixes: v })
        expect(Array.isArray(p?.wordFixes ?? [])).toBe(true)
      }),
      opts,
    )
  })

  it('sanitizeSummaries keeps only well-formed entries', () => {
    fc.assert(
      fc.property(fc.oneof(hostile, fc.array(hostile, { maxLength: 10 })), (v) => {
        for (const s of sanitizeSummaries(v)) {
          expect(s.id).toMatch(/^[A-Za-z0-9_-]{1,64}$/)
          expect(Number.isFinite(s.updatedAt)).toBe(true)
        }
      }),
      opts,
    )
  })

  it('brand kit from localStorage is validated like an imported file', () => {
    fc.assert(
      fc.property(hostile, (v) => {
        localStorage.setItem('oc:brand-kit', JSON.stringify(v) ?? 'null')
        const b = loadSavedBrand()
        if (b) expect(b).toEqual(sanitizeBrand(b))
      }),
      opts,
    )
    localStorage.removeItem('oc:brand-kit')
  })
})

describe('imported transcripts with absurd numbers', () => {
  it('timestamps never become Infinity and imports are clamped to 24 h', () => {
    expect(Number.isFinite(parseTimestamp('999999:00:00,000'))).toBe(true)
    expect(() => parseTimestamp(`${'9'.repeat(400)}:00:00,000`)).toThrow(Error)
    const t = importTranscript('a.srt', '1\n00:00:01,000 --> 999999:00:01,000\nhi\n', 0)
    expect(t.durationSec).toBe(MAX_MEDIA_SEC)
    const j = fromJSON(JSON.stringify({ transcript: { words: [{ text: 'a', start: 1e300, end: 1e308 }], durationSec: 1e308 } }))
    expect(j.transcript.durationSec).toBe(MAX_MEDIA_SEC)
    expect(j.transcript.words[0].end).toBe(MAX_MEDIA_SEC)
  })

  it('errors never echo file content', () => {
    expect(() => parseTimestamp('SECRET-ssh-rsa-AAAA')).toThrow(/^Bad timestamp in subtitle file$/)
    expect(() => fromJSON('{"secret": "ssh-rsa AAAA')).toThrow(/^Not an OpenCaptions JSON file$/)
  })
})

describe('download names', () => {
  it('safeFileName is always a short, plain, non-hidden name', () => {
    fc.assert(
      fc.property(fc.oneof(nastyString(300), fc.constantFrom('..', '../../etc/passwd', '.bashrc', 'CON', 'nul.txt', ' . ', '\u202e3pm.exe')), (s) => {
        const n = safeFileName(s)
        expect(n.length).toBeGreaterThan(0)
        expect(n.length).toBeLessThanOrEqual(100)
        expect(n).toMatch(/^[\p{L}\p{M}\p{N}._-]+$/u)
        expect(n.startsWith('.')).toBe(false)
        expect(n).not.toMatch(/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i)
      }),
      opts,
    )
    expect(safeFileName('আমার ভিডিও')).toBe('আমার-ভিডিও')
  })
})

describe('extension messages', () => {
  it('every parser accepts only its own shapes and never throws', () => {
    fc.assert(
      fc.property(hostile, (v) => {
        parseBackgroundMessage(v)
        parseOffscreenMessage(v)
        parseContentMessage(v)
        const s = sanitizeSettings(v)
        expect(typeof s.styleId).toBe('string')
      }),
      opts,
    )
  })
})
