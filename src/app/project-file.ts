import { assetBlobsFor } from '../broll/assets'
import { probeVideo } from '../lib/media'
import { downloadBlob, safeFileName } from '../lib/media'
import { getMedia } from '../state/media'
import { getThumb, loadAssets, loadMusic, loadStoredProject, saveAsset, saveMedia, saveMusic, saveProject, saveThumb } from '../state/persist'
import { newId, type Project } from '../state/project'
import { getProject } from '../state/store'
import { packedAssets } from '../projectfile/assets'
import { hasAiVoiceFix } from '../wordfix/types'
import { openStored } from './actions'

/**
 * Save / open .ocproj project files. The format code (zip, schema, migrations) is loaded on
 * demand so it never weighs on the first paint.
 */
const loadFormat = () => import('../projectfile')

export type ProjectBundle = Awaited<ReturnType<Awaited<ReturnType<typeof loadFormat>>['readProjectFile']>>

/** Videos above this are not embedded by default (the file would be unwieldy to share). */
export const EMBED_DEFAULT_LIMIT = 1024 * 1024 * 1024

export function usesAiVoice(p: Pick<Project, 'provenance'> & { dub?: { enabled?: boolean }; wordFixes?: Project['wordFixes'] }): boolean {
  return p.provenance?.aiVoice === true || p.dub?.enabled === true || hasAiVoiceFix(p)
}

async function pack(project: Project, media: Blob | null, opts: { includeMedia: boolean; onProgress?: (p: number) => void }): Promise<Blob> {
  const { saveProjectFile } = await loadFormat()
  const ids = packedAssets(project).map((a) => a.id)
  const live = assetBlobsFor(ids)
  const missing = ids.filter((id) => !live[id])
  const assets = missing.length ? { ...(await loadAssets(project.id, missing)), ...live } : live
  const music = project.audio?.music.source.kind === 'file' ? await loadMusic(project.id) : null
  return saveProjectFile(project, {
    media: opts.includeMedia ? media : null,
    music,
    assets,
    thumb: await getThumb(project.id),
    aiVoice: usesAiVoice(project),
    onProgress: opts.onProgress,
  })
}

/** Download the open project as `<name>.ocproj`. */
export async function downloadCurrentProject(opts: { includeMedia: boolean; onProgress?: (p: number) => void }): Promise<Blob> {
  const p = getProject()
  if (!p) throw new Error('No project is open')
  const blob = await pack(p, getMedia()?.blob ?? null, opts)
  downloadBlob(blob, `${safeFileName(p.name)}.ocproj`)
  return blob
}

/** Download a project from the dashboard without opening it (video embedded unless it is over 1 GB). */
export async function downloadStoredProject(id: string, opts: { includeMedia: boolean }): Promise<boolean> {
  const stored = await loadStoredProject(id)
  if (!stored) return false
  const includeMedia = opts.includeMedia && !!stored.media && stored.media.size <= EMBED_DEFAULT_LIMIT
  const blob = await pack(stored.project, stored.media, { includeMedia })
  downloadBlob(blob, `${safeFileName(stored.project.name)}.ocproj`)
  return true
}

/** Parse and validate a picked .ocproj / project .json. Throws a ProjectFileError / ZipError. */
export async function readProjectBundle(file: Blob): Promise<ProjectBundle> {
  const { readProjectFile } = await loadFormat()
  return readProjectFile(file)
}

/**
 * Store an opened project file locally and open it in the editor. A project whose id already
 * exists here is imported as a copy, so opening a file never overwrites local work.
 * Returns false when the file has no video: call `relinkAndOpen` with the original clip.
 */
export async function openProjectBundle(bundle: ProjectBundle): Promise<boolean> {
  if (!bundle.media) return false
  await store(bundle, bundle.media)
  return openStored(bundle.project.id)
}

/** Open a project file that was saved without its video, using the clip the user picked. */
export async function relinkAndOpen(bundle: ProjectBundle, video: File): Promise<boolean> {
  const info = await probeVideo(video, video.name)
  if (!info.width || !info.height) throw new Error('This file could not be read as video. Try MP4 (H.264) or WebM.')
  bundle.project.media = info
  await store(bundle, video)
  return openStored(bundle.project.id)
}

async function store(bundle: ProjectBundle, media: Blob): Promise<void> {
  const p = bundle.project
  if (await loadStoredProject(p.id)) p.id = newId()
  if (bundle.provenance.aiVoice) p.provenance = { ...p.provenance, aiVoice: true }
  p.updatedAt = Date.now()
  await saveMedia(p.id, media)
  if (bundle.music) await saveMusic(p.id, bundle.music)
  if (bundle.thumb) await saveThumb(p.id, bundle.thumb)
  for (const [assetId, blob] of Object.entries(bundle.assets)) await saveAsset(p.id, assetId, blob)
  await saveProject(p)
}
