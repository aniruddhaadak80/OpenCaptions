import { ProjectFileError } from './schema'

/**
 * .ocproj format versions. Bump CURRENT_VERSION and add a step to MIGRATIONS whenever the
 * manifest or project shape changes in a way older readers would get wrong. Every step takes the
 * document at version N and returns it at version N + 1; steps only reshape data, validation
 * happens once at the end (schema.ts).
 *
 * - v0: a bare Project object with no envelope (what the app keeps in IndexedDB, and what early
 *   builds and hand-written tools produced). No embedded files.
 * - v1: { format, version, generator, savedAt, project, files: { media?, music?, thumb?, assets[] } }.
 *   Media files sit next to project.json in the archive.
 * - v2: adds `provenance: { aiVoice }` (did this project use an AI voice / dub), which the
 *   Content Credentials export records. v1 files get it from `project.dub.enabled` when present.
 */
export const FORMAT_ID = 'opencaptions.project'
export const CURRENT_VERSION = 2

type Doc = Record<string, unknown>
const isObj = (v: unknown): v is Doc => v !== null && typeof v === 'object' && !Array.isArray(v)

const MIGRATIONS: Record<number, (doc: Doc) => Doc> = {
  0: (project) => ({
    format: FORMAT_ID,
    version: 1,
    generator: 'unknown',
    savedAt: new Date(typeof project.updatedAt === 'number' ? project.updatedAt : Date.now()).toISOString(),
    project,
    files: { assets: [] },
  }),
  1: (doc) => {
    const project = isObj(doc.project) ? doc.project : {}
    const files = isObj(doc.files) ? doc.files : { assets: [] }
    const aiVoice = isObj(project.dub) && project.dub.enabled === true
    return { ...doc, version: 2, files: { assets: [], ...files }, provenance: { aiVoice } }
  },
}

/** Version of a parsed project.json, or 0 for a bare project. Throws for anything else. */
export function detectVersion(doc: unknown): number {
  if (!isObj(doc)) throw new ProjectFileError('This is not an OpenCaptions project', 'not-project')
  if (doc.format === FORMAT_ID) {
    const v = doc.version
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) throw new ProjectFileError('Unknown project file version', 'invalid')
    return v
  }
  if (doc.format === undefined && typeof doc.id === 'string' && Array.isArray(doc.words)) return 0
  throw new ProjectFileError('This is not an OpenCaptions project', 'not-project')
}

/** Bring any supported project.json up to CURRENT_VERSION. */
export function migrate(doc: unknown): Doc {
  let v = detectVersion(doc)
  if (v > CURRENT_VERSION) {
    throw new ProjectFileError(`This project was saved by a newer OpenCaptions (format v${v}). Update the app to open it.`, 'newer-version')
  }
  let cur = doc as Doc
  while (v < CURRENT_VERSION) {
    const step = MIGRATIONS[v]
    if (!step) throw new ProjectFileError(`No migration from format v${v}`, 'invalid')
    cur = step(cur)
    v++
    cur.version = v
  }
  return cur
}
