import { describe, expect, it } from 'vitest'
import {
  isExtensionPage,
  isOwnSender,
  parseBackgroundMessage,
  parseContentMessage,
  parseOffscreenMessage,
  sanitizeStatus,
  sanitizeWords,
} from '../src/shared/messages'
import { DEFAULT_SETTINGS, sanitizeSettings } from '../src/shared/settings'

const words = [{ id: 'l0', text: 'নমস্কার', start: 0.2, end: 0.6 }]

describe('settings', () => {
  it('falls back to defaults for junk', () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS)
    expect(sanitizeSettings({ language: 'xx', model: 'huge', styleId: '<img>', size: 'big', position: NaN, translateTo: 'klingon' })).toEqual(DEFAULT_SETTINGS)
  })
  it('keeps valid values and snaps numbers to the offered choices', () => {
    const s = sanitizeSettings({ language: 'bn', model: 'base', styleId: 'karaoke', size: 1.25, position: 0.2, translateTo: 'en', extra: 1 })
    expect(s).toEqual({ language: 'bn', model: 'base', styleId: 'karaoke', size: 1.3, position: 0.18, translateTo: 'en' })
  })
})

describe('message guards', () => {
  it('accepts well-formed words and strips extra fields', () => {
    expect(sanitizeWords([{ ...words[0], html: '<b>' }])).toEqual(words)
  })
  it('rejects malformed words', () => {
    expect(sanitizeWords('x')).toBeNull()
    expect(sanitizeWords([{ id: 1, text: 'a', start: 0, end: 1 }])).toBeNull()
    expect(sanitizeWords([{ id: 'a', text: 'a', start: 2, end: 1 }])).toBeNull()
    expect(sanitizeWords([{ id: 'a', text: 'a', start: -1, end: 1 }])).toBeNull()
    expect(sanitizeWords([{ id: 'a', text: 'a'.repeat(201), start: 0, end: 1 }])).toBeNull()
    expect(sanitizeWords(Array.from({ length: 2001 }, () => words[0]))).toBeNull()
  })
  it('validates status fields', () => {
    expect(sanitizeStatus({ state: 'nope' })).toBeNull()
    expect(sanitizeStatus({ state: 'loading', progress: 7, language: 'en<', device: 'gpu', error: 'x y' })).toEqual({ state: 'loading', progress: 1 })
    expect(sanitizeStatus({ state: 'error', error: 'errModel', tabId: 3 })).toEqual({ state: 'error', error: 'errModel', tabId: 3 })
  })
  it('routes background messages by type', () => {
    expect(parseBackgroundMessage({ to: 'background', type: 'start', tabId: 4, settings: {} })).toEqual({
      to: 'background',
      type: 'start',
      tabId: 4,
      settings: DEFAULT_SETTINGS,
    })
    expect(parseBackgroundMessage({ to: 'background', type: 'start' })).toBeNull()
    expect(parseBackgroundMessage({ to: 'content', type: 'stop' })).toBeNull()
    expect(parseBackgroundMessage({ to: 'background', type: 'eval' })).toBeNull()
    expect(parseBackgroundMessage({ to: 'background', type: 'words', words, captureNowSec: 3, language: 'bn' })).toMatchObject({ type: 'words' })
    expect(parseBackgroundMessage({ to: 'background', type: 'translated', cues: [{ start: 0, end: 1, text: 'hello' }] })).toMatchObject({ type: 'translated' })
    expect(parseBackgroundMessage({ to: 'background', type: 'translated', cues: [{ start: 1, end: 0, text: 'x' }] })).toBeNull()
  })
  it('only accepts a non-empty stream id for the offscreen document', () => {
    expect(parseOffscreenMessage({ to: 'offscreen', type: 'capture-start', streamId: '' })).toBeNull()
    expect(parseOffscreenMessage({ to: 'offscreen', type: 'capture-start', streamId: 'abc', settings: { model: 'base' } })).toMatchObject({
      streamId: 'abc',
      settings: { model: 'base' },
    })
    expect(parseOffscreenMessage({ to: 'offscreen', type: 'capture-stop' })).toEqual({ to: 'offscreen', type: 'capture-stop' })
  })
  it('validates fonts sent to the content script', () => {
    const ok = { family: 'Montserrat', weight: '100 900', data: 'AAAA' }
    expect(parseContentMessage({ to: 'content', type: 'show', settings: {}, fonts: [ok] })).toMatchObject({ fonts: [ok] })
    expect(parseContentMessage({ to: 'content', type: 'show', settings: {}, fonts: [{ ...ok, family: 'x"; }' }] })).toBeNull()
    expect(parseContentMessage({ to: 'content', type: 'show', settings: {}, fonts: [{ ...ok, data: '<script>' }] })).toBeNull()
    expect(parseContentMessage({ to: 'content', type: 'hide' })).toEqual({ to: 'content', type: 'hide' })
    expect(parseContentMessage({ to: 'content', type: 'words', words: 'x', captureNowSec: 1, language: 'en' })).toBeNull()
  })
  it('checks senders', () => {
    expect(isOwnSender({ id: 'abc' }, 'abc')).toBe(true)
    expect(isOwnSender({ id: 'evil' }, 'abc')).toBe(false)
    expect(isExtensionPage({ id: 'abc', url: 'chrome-extension://abc/popup/popup.html' }, 'abc')).toBe(true)
    expect(isExtensionPage({ id: 'abc', url: 'https://example.com/' }, 'abc')).toBe(false)
    expect(isExtensionPage({ id: 'abc' }, 'abc')).toBe(false)
  })
})
