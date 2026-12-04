/**
 * Disk-backed export output. Long exports stream the muxed file into the Origin Private File
 * System instead of growing an ArrayBuffer, so memory stays flat however long the video is; the
 * finished File is read from disk only when it is saved. Works in the export worker and on the
 * main thread (Chrome, Edge, Firefox; Safari lacks createWritable and keeps the in-memory path).
 */
const PREFIX = 'oc-export-'

export interface DiskOutput {
  /** Accepts Mediabunny StreamTarget chunks ({ type: 'write', data, position }). */
  writable: WritableStream
  /** The finished file (call after the muxer closed the stream). */
  file(): Promise<File>
  discard(): Promise<void>
}

type Dir = FileSystemDirectoryHandle & { entries?: () => AsyncIterable<[string, FileSystemHandle]> }

async function root(): Promise<Dir | null> {
  try {
    const storage = (globalThis.navigator as Navigator | undefined)?.storage
    if (!storage?.getDirectory) return null
    return (await storage.getDirectory()) as Dir
  } catch {
    return null
  }
}

/** Delete export files left by earlier sessions (each export replaces the previous one). */
export async function clearDiskOutputs(keep?: string): Promise<void> {
  const dir = await root()
  if (!dir?.entries) return
  const names: string[] = []
  for await (const [name] of dir.entries()) if (name.startsWith(PREFIX) && name !== keep) names.push(name)
  await Promise.all(names.map((n) => dir.removeEntry(n).catch(() => undefined)))
}

/** A fresh OPFS file to stream into, or null when this browser cannot write one. */
export async function createDiskOutput(ext: string): Promise<DiskOutput | null> {
  const dir = await root()
  if (!dir) return null
  const name = `${PREFIX}${Date.now().toString(36)}.${ext}`
  try {
    await clearDiskOutputs()
    const handle = await dir.getFileHandle(name, { create: true })
    const createWritable = (handle as FileSystemFileHandle & { createWritable?: () => Promise<WritableStream> }).createWritable
    if (!createWritable) {
      await dir.removeEntry(name).catch(() => undefined)
      return null
    }
    const writable = await createWritable.call(handle)
    return {
      writable,
      file: () => handle.getFile(),
      async discard() {
        await writable.abort().catch(() => undefined)
        await dir.removeEntry(name).catch(() => undefined)
      },
    }
  } catch {
    return null
  }
}
