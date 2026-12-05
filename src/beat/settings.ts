/**
 * Beat-sync settings (persisted on the project). The analysed grid is stored with the music key
 * it was measured on, so the exporter can use it without decoding the music again.
 */
import type { AudioPro } from '../audio/settings'
import { BEDS } from '../audio/beds'
import type { BeatGrid } from './detect'

export type BeatDivision = 1 | 2 | 4
export type TempoScale = 0.5 | 1 | 2

export interface BeatSync {
  enabled: boolean
  /** 0..1: how hard edits are pulled onto the beat and how big the beat accents are. */
  strength: number
  /** Caption word pops land on (and pulse with) the beat. */
  captions: boolean
  /** Zoom punch-ins snap to beats, plus a light punch on the beat grid. */
  zooms: boolean
  /** B-roll in and out points snap to beats. */
  broll: boolean
  /** Manual nudge of the whole grid in milliseconds (-250..250). */
  offsetMs: number
  /** Use every beat, every other beat, or one per bar. */
  division: BeatDivision
  /** Half or double the detected tempo when the detector picked the wrong octave. */
  tempo: TempoScale
  /** Last analysis; valid only while `grid.key` matches the current music key. */
  grid?: BeatGrid | null
}

export const DEFAULT_BEAT: BeatSync = {
  enabled: false,
  strength: 0.7,
  captions: true,
  zooms: true,
  broll: true,
  offsetMs: 0,
  division: 2,
  tempo: 1,
  grid: null,
}

const clamp = (v: number, a: number, b: number) => (Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : a)

export function beatOf(p: { beat?: Partial<BeatSync> | null }): BeatSync {
  const b = p.beat
  if (!b) return DEFAULT_BEAT
  const m = { ...DEFAULT_BEAT, ...b }
  return {
    ...m,
    strength: clamp(m.strength, 0, 1),
    offsetMs: clamp(m.offsetMs, -250, 250),
    division: m.division === 1 || m.division === 4 ? m.division : 2,
    tempo: m.tempo === 0.5 || m.tempo === 2 ? m.tempo : 1,
  }
}

/** Identity of the current music source (matches the preview mix's cache key), or null when off. */
export function musicKeyOf(projectId: string, a: AudioPro): string | null {
  if (!a.music.enabled) return null
  const s = a.music.source
  return s.kind === 'bed' ? `bed:${s.id}` : `file:${projectId}:${s.at}`
}

/**
 * The built-in beds are rendered in code on a known grid (4 bars of 4/4 from t = 0), so their
 * grid is exact and needs no analysis.
 */
export function bedGrid(id: string, key: string): BeatGrid | null {
  const bed = BEDS.find((b) => b.id === id)
  if (!bed) return null
  const period = 60 / bed.bpm
  return { bpm: bed.bpm, period, phase: 0, downbeat: 0, duration: 16 * period, confidence: 1, onsets: [], key }
}

/** A stored grid is usable only for the music it was measured on. */
export function gridFor(b: BeatSync, key: string | null): BeatGrid | null {
  if (!key || !b.grid || b.grid.key !== key) return null
  const g = b.grid
  if (!(g.period > 0) || !(g.duration > 0) || !Number.isFinite(g.phase)) return null
  return g
}
