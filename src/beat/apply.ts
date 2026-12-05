/**
 * Applies beat sync to an edit's motion plan and B-roll (pure; shared by the preview hooks and the
 * exporter's `deriveEdit`, so both render the same frames).
 */
import type { TimeRange } from '../engine/types'
import type { FxPlan } from '../ai/fx'
import type { Broll } from '../broll/types'
import { audioOf, type AudioPro } from '../audio/settings'
import { beatOf, gridFor, musicKeyOf, type BeatSync } from './settings'
import { beatPunches, buildBeatPlan, divideBeats, mergeZooms, syncBroll, syncZooms, type BeatPlan } from './sync'

/** The beat plan for a project's edit, or undefined when beat sync is off or not analysed yet. */
export function beatPlanFor(
  p: { id: string; audio?: Partial<AudioPro>; beat?: Partial<BeatSync> | null },
  kept: readonly TimeRange[],
  editedDuration: number,
): BeatPlan | undefined {
  const b = beatOf(p)
  if (!b.enabled) return undefined
  const grid = gridFor(b, musicKeyOf(p.id, audioOf(p)))
  if (!grid) return undefined
  return buildBeatPlan(grid, b, kept, editedDuration)
}

/** Zooms snapped to the beat, plus light beat punches. */
export function withBeatFx(fx: FxPlan | undefined, plan: BeatPlan | undefined, b: BeatSync, kept: readonly TimeRange[]): FxPlan | undefined {
  if (!plan || !b.zooms || b.strength <= 0) return fx
  const snapped = fx?.zooms.length ? syncZooms(fx.zooms, plan.grid, kept, plan.window, b.strength) : []
  const punches = beatPunches(divideBeats(plan.beats, b.division), kept, b.strength, snapped)
  const zooms = mergeZooms(snapped, punches)
  if (!zooms.length && !fx?.track) return fx
  return { zooms, track: fx?.track ?? null }
}

/** B-roll with in/out points on the beat. */
export function withBeatBroll<T extends Broll | undefined>(broll: T, plan: BeatPlan | undefined, b: BeatSync, kept: readonly TimeRange[]): T {
  if (!broll || !plan || !b.broll || b.strength <= 0) return broll
  return syncBroll(broll, plan.grid, kept, plan.window, b.strength) as T
}
