import { useEffect } from 'react'
import { musicLoop } from '../audio/apply'
import { audioOf } from '../audio/settings'
import { getProject, updateProject, useProject } from '../state/store'
import { analyzeBeats } from './analyze'
import { beatOf, bedGrid, gridFor, musicKeyOf, type BeatSync } from './settings'
import { setBeatStatus } from './status'

/** Patch the project's beat-sync settings (one undo step; slider drags coalesce by `key`). */
export function setBeat(patch: Partial<BeatSync> | ((b: BeatSync) => Partial<BeatSync>), key?: string): void {
  updateProject(
    (p) => {
      const cur = beatOf(p)
      return { ...p, beat: { ...cur, ...(typeof patch === 'function' ? patch(cur) : patch) } }
    },
    key ? { key } : {},
  )
}

/** Analysis sample rate: plenty for onsets, 4x less work than 44.1 kHz. */
const ANALYSIS_SR = 22050

/**
 * Keeps the stored beat grid in step with the music: built-in beds use their known grid, an
 * uploaded track is analysed once in a worker and the grid is saved on the project.
 */
export function useBeatAnalysis(): void {
  const id = useProject((p) => p.id)
  const enabled = useProject((p) => !!p.beat?.enabled)
  const key = useProject((p) => musicKeyOf(p.id, audioOf(p)))
  const gridKey = useProject((p) => p.beat?.grid?.key ?? null)
  useEffect(() => {
    if (!enabled) return setBeatStatus({ state: 'idle' })
    if (!key) return setBeatStatus({ state: 'none' })
    const p = getProject()
    if (!p || p.id !== id) return
    if (gridFor(beatOf(p), key)) return setBeatStatus({ state: 'ready' })
    const a = audioOf(p)
    const save = (grid: BeatSync['grid']) =>
      updateProject((q) => (musicKeyOf(q.id, audioOf(q)) === key ? { ...q, beat: { ...beatOf(q), grid } } : q), { undoable: false })
    if (a.music.source.kind === 'bed') {
      save(bedGrid(a.music.source.id, key))
      return setBeatStatus({ state: 'ready' })
    }
    let live = true
    setBeatStatus({ state: 'working' })
    musicLoop(p, a, ANALYSIS_SR)
      .then((loop) => (loop ? analyzeBeats(loop.data, ANALYSIS_SR) : null))
      .then((g) => {
        if (!live) return
        if (!g) return setBeatStatus({ state: 'error' })
        save({ ...g, key })
        setBeatStatus({ state: 'ready' })
      })
      .catch((e: Error) => {
        console.warn('[beat] analysis failed:', e.message)
        if (live) setBeatStatus({ state: 'error' })
      })
    return () => {
      live = false
    }
  }, [id, enabled, key, gridKey])
}
