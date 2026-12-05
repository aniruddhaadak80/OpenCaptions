/**
 * Hard limits for untrusted input. Imported files, restored storage and messages are clamped to
 * these so a crafted file can never make the editor loop over billions of seconds or words.
 * They sit far above anything a real project reaches.
 */

/** Longest media / timeline we accept: 24 hours. */
export const MAX_MEDIA_SEC = 24 * 3600
/** Words in one transcript (about 20 hours of fast speech). */
export const MAX_WORDS = 200_000
/** Caption pages in one imported .json. */
export const MAX_PAGES = 50_000
/** Largest subtitle / transcript / project text file we read: 32 MB. */
export const MAX_TEXT_FILE_BYTES = 32 * 1024 * 1024

/** `v` clamped to [0, MAX_MEDIA_SEC]; NaN becomes 0. */
export function clampTime(v: number): number {
  return v > 0 ? Math.min(v, MAX_MEDIA_SEC) : 0
}

/** Throws when a file is too large to read as text. */
export function assertTextFileSize(file: { size: number }, limit = MAX_TEXT_FILE_BYTES): void {
  if (!(file.size <= limit)) throw new Error(`File is too large (limit ${Math.round(limit / 1024 / 1024)} MB)`)
}
