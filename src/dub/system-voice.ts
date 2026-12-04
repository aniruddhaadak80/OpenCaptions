/**
 * Preview-only fallback: speak the dubbed lines with the browser's own voices (Web Speech API).
 * The audio can't be captured, so it never reaches the export; the panel says so.
 */
import type { DubSegment } from './settings'

export function speechSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined'
}

/** System voices for a language (prefix match: "hi" matches "hi-IN"). */
export function systemVoices(lang: string): SpeechSynthesisVoice[] {
  if (!speechSupported()) return []
  return window.speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().split(/[-_]/)[0] === lang)
}

/** The line that should start speaking at `t` (within `window` seconds of its start), if any. */
export function lineStartingAt(segments: readonly DubSegment[], t: number, window = 0.3): DubSegment | null {
  for (const s of segments) if (t >= s.start && t < Math.min(s.end, s.start + window)) return s
  return null
}

export class SystemVoicePreview {
  private spoken = new Set<string>()
  private last = -1

  tick(time: number, playing: boolean, segments: readonly DubSegment[], lang: string, voiceURI: string): void {
    if (!speechSupported()) return
    const synth = window.speechSynthesis
    // Pause or seek back: stop talking and allow lines to be spoken again.
    if (!playing || time < this.last - 0.05 || time > this.last + 1) {
      if (synth.speaking || synth.pending) synth.cancel()
      if (!playing || time < this.last - 0.05) this.spoken.clear()
    }
    this.last = time
    if (!playing) return
    const line = lineStartingAt(segments, time)
    if (!line || this.spoken.has(line.id) || !line.text.trim()) return
    this.spoken.add(line.id)
    const u = new SpeechSynthesisUtterance(line.text)
    u.lang = lang
    const v = voiceURI ? synth.getVoices().find((x) => x.voiceURI === voiceURI) : systemVoices(lang)[0]
    if (v) u.voice = v
    // Squeeze long lines a little so they end near the next one.
    const chars = Array.from(line.text).length
    u.rate = Math.min(1.6, Math.max(1, chars * 0.07 / Math.max(0.5, line.end - line.start)))
    synth.speak(u)
  }

  stop(): void {
    if (speechSupported()) window.speechSynthesis.cancel()
    this.spoken.clear()
    this.last = -1
  }
}
