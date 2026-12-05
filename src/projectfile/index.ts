import type { Project } from '../state/project'
import { packedAssets } from './assets'
import { CURRENT_VERSION, FORMAT_ID, migrate } from './migrate'
import { ProjectFileError, validateProject } from './schema'
import { entryBlob, entryBytes, GiB, MiB, readZip, safeSegment, writeZip, ZipError, type ZipEntry, type ZipInput } from './zip'

export { ProjectFileError } from './schema'
export { ZipError } from './zip'
export { CURRENT_VERSION, FORMAT_ID } from './migrate'

/** File extension and MIME type of an OpenCaptions project. */
export const PROJECT_EXT = '.ocproj'
export const PROJECT_MIME = 'application/vnd.opencaptions.project+zip'

/** Limits for reading a project file (and for deciding whether to embed the video when saving). */
export const PROJECT_LIMITS = {
  /** Biggest .ocproj we open. Stored media is read as a slice, so this is mostly a sanity bound. */
  maxArchiveBytes: 2 * GiB,
  /** project.json, uncompressed. */
  maxJsonBytes: 32 * MiB,
  /** The main video. */
  maxMediaBytes: 2 * GiB - 64 * MiB,
  /** Music bed, B-roll asset or thumbnail. */
  maxAssetBytes: 512 * MiB,
  maxEntries: 256,
}

export interface FileRef {
  path: string
  name: string
  type: string
  size: number
}

export interface ProjectManifest {
  format: typeof FORMAT_ID
  version: number
  generator: string
  savedAt: string
  project: Project
  files: { media?: FileRef; music?: FileRef; thumb?: FileRef; assets: (FileRef & { id: string })[] }
  provenance: { aiVoice: boolean }
}

export interface ProjectBundle {
  project: Project
  media: Blob | null
  music: Blob | null
  thumb: Blob | null
  assets: Record<string, Blob>
  /** Format version the file was written in (before migration). */
  sourceVersion: number
  provenance: { aiVoice: boolean }
}

export interface SaveOptions {
  media?: Blob | null
  music?: Blob | null
  thumb?: Blob | null
  assets?: Record<string, Blob>
  generator?: string
  aiVoice?: boolean
  now?: Date
  onProgress?: (p: number) => void
}

const extOf = (type: string, fallback: string) => {
  const sub = type.split('/')[1]?.split(';')[0] ?? ''
  const map: Record<string, string> = { quicktime: 'mov', 'x-matroska': 'mkv', mpeg: 'mp3', 'x-wav': 'wav', wave: 'wav', jpeg: 'jpg', 'svg+xml': 'svg' }
  return (map[sub] ?? sub.replace(/[^a-z0-9]/g, '').slice(0, 5)) || fallback
}

function ref(dir: string, name: string, blob: Blob, fallbackExt: string): FileRef {
  let file = safeSegment(name, dir)
  if (!file.includes('.')) file = `${file}.${extOf(blob.type, fallbackExt)}`
  return { path: `${dir}/${file}`, name: name.slice(0, 255), type: blob.type.slice(0, 100), size: blob.size }
}

/** Pack a project (and, optionally, its video, music, B-roll and thumbnail) into an .ocproj Blob. */
export async function saveProjectFile(project: Project, opts: SaveOptions = {}): Promise<Blob> {
  const entries: ZipInput[] = []
  const files: ProjectManifest['files'] = { assets: [] }
  if (opts.media) {
    if (opts.media.size > PROJECT_LIMITS.maxMediaBytes) throw new ProjectFileError('The video is too large to embed; save without it', 'invalid')
    files.media = ref('media', project.media?.name ?? 'video.mp4', opts.media, 'mp4')
    entries.push({ name: files.media.path, data: opts.media })
  }
  if (opts.music) {
    const src = project.audio?.music.source
    files.music = ref('music', src && src.kind === 'file' ? src.name : 'music', opts.music, 'mp3')
    entries.push({ name: files.music.path, data: opts.music })
  }
  for (const a of packedAssets(project)) {
    const blob = opts.assets?.[a.id]
    if (!blob) continue
    const r = { ...ref('assets', `${a.id}.${extOf(blob.type || a.mime, 'bin')}`, blob, 'bin'), name: a.name, id: a.id }
    files.assets.push(r)
    entries.push({ name: r.path, data: blob })
  }
  if (opts.thumb) {
    files.thumb = { path: 'thumb.jpg', name: 'thumb.jpg', type: opts.thumb.type, size: opts.thumb.size }
    entries.push({ name: 'thumb.jpg', data: opts.thumb })
  }
  const manifest: ProjectManifest = {
    format: FORMAT_ID,
    version: CURRENT_VERSION,
    generator: opts.generator ?? 'OpenCaptions',
    savedAt: (opts.now ?? new Date()).toISOString(),
    project,
    files,
    provenance: { aiVoice: !!opts.aiVoice },
  }
  // project.json goes first so a reader (or a person with unzip) finds it immediately.
  entries.unshift({ name: 'project.json', data: new TextEncoder().encode(JSON.stringify(manifest)), compress: true })
  return new Blob([await writeZip(entries, { now: opts.now, onProgress: opts.onProgress })], { type: PROJECT_MIME })
}

function fileRef(v: unknown, dir: string): FileRef | undefined {
  if (!v || typeof v !== 'object') return undefined
  const r = v as Record<string, unknown>
  if (typeof r.path !== 'string' || !r.path.startsWith(`${dir}/`)) return undefined
  return {
    path: r.path,
    name: typeof r.name === 'string' ? r.name.slice(0, 255) : r.path.slice(dir.length + 1),
    type: typeof r.type === 'string' && /^[\w.+-]+\/[\w.+-]+$/.test(r.type) ? r.type : '',
    size: typeof r.size === 'number' ? r.size : 0,
  }
}

function need(entries: Map<string, ZipEntry>, path: string): ZipEntry {
  const e = entries.get(path)
  if (!e) throw new ProjectFileError(`The project file is missing ${path}`, 'missing')
  return e
}

/**
 * Read and validate an .ocproj (or a bare project .json). Never trusts the archive: paths,
 * sizes, checksums and the project schema are all checked before anything is returned.
 */
export async function readProjectFile(file: Blob): Promise<ProjectBundle> {
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer())
  const isZip = head[0] === 0x50 && head[1] === 0x4b
  let doc: unknown
  let entries = new Map<string, ZipEntry>()
  if (isZip) {
    entries = await readZip(file, {
      maxArchiveBytes: PROJECT_LIMITS.maxArchiveBytes,
      maxEntryBytes: PROJECT_LIMITS.maxMediaBytes,
      maxTotalBytes: PROJECT_LIMITS.maxArchiveBytes,
      maxEntries: PROJECT_LIMITS.maxEntries,
      maxRatio: 200,
    })
    const json = await entryBytes(need(entries, 'project.json'), PROJECT_LIMITS.maxJsonBytes)
    doc = parseJson(json)
  } else {
    if (file.size > PROJECT_LIMITS.maxJsonBytes) throw new ProjectFileError('Project file is too large', 'invalid')
    doc = parseJson(new Uint8Array(await file.arrayBuffer()))
  }
  const sourceVersion = (() => {
    const d = doc as Record<string, unknown> | null
    return d && typeof d === 'object' && typeof d.version === 'number' ? d.version : 0
  })()
  const m = migrate(doc)
  const project = validateProject(m.project)
  const files = (m.files && typeof m.files === 'object' ? m.files : {}) as Record<string, unknown>
  // Only media types become Blob types: an archive cannot mint a text/html blob: URL.
  const mediaType = (t: string) => (/^(image|video|audio)\/[\w.+-]+$/.test(t) ? t : '')
  const mediaRef = fileRef(files.media, 'media')
  const musicRef = fileRef(files.music, 'music')
  const media = mediaRef ? await entryBlob(need(entries, mediaRef.path), PROJECT_LIMITS.maxMediaBytes, mediaType(mediaRef.type || project.media?.type || '')) : null
  const music = musicRef ? await entryBlob(need(entries, musicRef.path), PROJECT_LIMITS.maxAssetBytes, mediaType(musicRef.type)) : null
  const thumbEntry = entries.get('thumb.jpg')
  const thumb = thumbEntry ? await entryBlob(thumbEntry, 8 * MiB, 'image/jpeg').catch(() => null) : null
  const assets: Record<string, Blob> = {}
  const listed = packedAssets(project)
  const known = new Set(listed.map((a) => a.id))
  for (const a of Array.isArray(files.assets) ? files.assets.slice(0, PROJECT_LIMITS.maxEntries) : []) {
    const r = fileRef(a, 'assets')
    const id = (a as Record<string, unknown>)?.id
    if (!r || typeof id !== 'string' || !known.has(id)) continue
    const mime = mediaType(listed.find((x) => x.id === id)?.mime || r.type)
    // defineProperty: an asset id of "__proto__" (allowed by the id alphabet) stays an own key.
    Object.defineProperty(assets, id, { value: await entryBlob(need(entries, r.path), PROJECT_LIMITS.maxAssetBytes, mime), enumerable: true, writable: true, configurable: true })
  }
  const prov = m.provenance as { aiVoice?: unknown } | undefined
  return { project, media, music, thumb, assets, sourceVersion, provenance: { aiVoice: prov?.aiVoice === true } }
}

function parseJson(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    throw new ProjectFileError('project.json is not valid JSON', 'invalid')
  }
}

export function isProjectFileName(name: string): boolean {
  return name.toLowerCase().endsWith(PROJECT_EXT)
}

/** True for the errors this module raises on purpose (shown to the user as-is). */
export function isProjectFileError(e: unknown): e is ProjectFileError | ZipError {
  return e instanceof ProjectFileError || e instanceof ZipError
}
