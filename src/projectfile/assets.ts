import type { Project } from '../state/project'

/** Media blobs a project points at by id: B-roll clips plus the podcast multicam's second camera. */
export function packedAssets(project: Project): { id: string; name: string; mime: string }[] {
  const out = (project.broll?.assets ?? []).map((a) => ({ id: a.id, name: a.name, mime: a.mime }))
  const camB = project.speakers?.multicam?.camB
  if (camB && !out.some((a) => a.id === camB.assetId)) out.push({ id: camB.assetId, name: camB.name, mime: '' })
  return out
}
