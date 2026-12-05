/**
 * The dub in the audio chain (export and preview): load the stored clips, lay them on the
 * edited timeline and mix them over the ducked original.
 */
import type { AudioPCM } from '../export/types'
import type { TimeRange } from '../engine/types'
import { loadDubAudio } from '../state/persist'
import type { Project } from '../state/project'
import { dubExportable, dubOf, type DubSettings } from './settings'
import { buildDubTrack, mixDub, toEdited, type DubClip, type DubTrack } from './track'
import { mergeSpeech } from '../audio/duck'

/** The stored clips of the project's current dub (null when missing or stale). */
export async function loadDubClips(p: Pick<Project, 'id' | 'dub'>): Promise<Record<string, DubClip> | null> {
  const d = dubOf(p)
  if (!d.audioKey) return null
  const stored = await loadDubAudio(p.id, d.audioKey)
  if (!stored) return null
  const out: Record<string, DubClip> = {}
  for (const [id, data] of Object.entries(stored.clips)) out[id] = { data, sampleRate: stored.sampleRate }
  return out
}

/** Edited-timeline spans of the dub's lines (used to duck the original for system voices). */
export function dubRegions(d: DubSettings, kept: readonly TimeRange[]): TimeRange[] {
  return mergeSpeech(
    d.segments.map((s) => ({ start: toEdited(s.start, kept), end: toEdited(s.end, kept) })),
    0.6,
  )
}

/**
 * Export: mix the dub into the spliced (edited-timeline) audio. A silent source gets a silent
 * base track. Returns whether a dub was mixed (the export then carries the "AI dubbed" label).
 */
export async function withDub(
  audio: AudioPCM | null,
  p: Pick<Project, 'id' | 'dub'>,
  kept: readonly TimeRange[],
  editedDuration: number,
): Promise<{ audio: AudioPCM | null; dubbed: boolean; track?: DubTrack }> {
  const d = dubOf(p)
  if (!dubExportable(d)) return { audio, dubbed: false }
  const clips = await loadDubClips(p).catch(() => null)
  if (!clips || !Object.keys(clips).length) {
    console.warn('[dub] dub audio is missing for this project; exporting without it')
    return { audio, dubbed: false }
  }
  const sr = audio?.sampleRate ?? 48000
  const base: AudioPCM = audio ?? { channels: [new Float32Array(Math.ceil(editedDuration * sr))], sampleRate: sr }
  const track = buildDubTrack(d.segments, clips, kept, sr, editedDuration)
  return { audio: { channels: mixDub(base.channels, track, d), sampleRate: sr }, dubbed: true, track }
}
