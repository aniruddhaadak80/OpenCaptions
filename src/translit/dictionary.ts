/**
 * Per-user spelling dictionary for Roman-script captions ("kya" → "kyaa", "ভালো" → "valo").
 * Lives in localStorage on this device only and applies to every project.
 */
import { useSyncExternalStore } from 'react'
import { dictKey, splitPunct } from './translit'

export const DICT_STORAGE_KEY = 'oc:spelling-dict'
export const MAX_DICT_ENTRIES = 2000
export const MAX_DICT_CHARS = 64

export type SpellingDict = Readonly<Record<string, string>>

let dict: SpellingDict = Object.freeze({})
let loaded = false
const listeners = new Set<() => void>()

/** Keep only well-formed string pairs (the stored JSON could be anything). */
export function sanitizeDict(v: unknown): Record<string, string> {
  const out: [string, string][] = []
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return {}
  let n = 0
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (n >= MAX_DICT_ENTRIES) break
    if (typeof val !== 'string') continue
    const key = normalizeFrom(k)
    const spelling = normalizeTo(val)
    if (!key || !spelling || key.length > MAX_DICT_CHARS || spelling.length > MAX_DICT_CHARS) continue
    out.push([key, spelling])
    n++
  }
  // fromEntries defines own properties, so a "__proto__" key can't touch the prototype.
  return Object.fromEntries(out)
}

/** Key form of what the user typed in "replace": one word, no surrounding punctuation. */
export function normalizeFrom(s: string): string {
  return dictKey(splitPunct(s.trim().split(/\s+/)[0] ?? '')[1])
}

/** The user's preferred spelling: trimmed, single spaces (multi-word replacements are allowed). */
export function normalizeTo(s: string): string {
  return s.replace(/\s+/g, ' ').trim()
}

function ensureLoaded(): void {
  if (loaded) return
  loaded = true
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(DICT_STORAGE_KEY) : null
    if (raw) dict = Object.freeze(sanitizeDict(JSON.parse(raw)))
  } catch {
    /* corrupt or blocked storage: start empty */
  }
}

function commit(next: Record<string, string>): void {
  dict = Object.freeze(next)
  try {
    localStorage.setItem(DICT_STORAGE_KEY, JSON.stringify(dict))
  } catch {
    /* storage full or blocked: the dictionary still works for this session */
  }
  listeners.forEach((l) => l())
}

export function getDict(): SpellingDict {
  ensureLoaded()
  return dict
}

/** Add or replace an entry. Returns false when the input is empty or too long, or the dictionary is full. */
export function setSpelling(from: string, to: string): boolean {
  ensureLoaded()
  const key = normalizeFrom(from)
  const val = normalizeTo(to)
  if (!key || !val || key.length > MAX_DICT_CHARS || val.length > MAX_DICT_CHARS) return false
  if (!Object.hasOwn(dict, key) && Object.keys(dict).length >= MAX_DICT_ENTRIES) return false
  commit({ ...dict, [key]: val })
  return true
}

export function removeSpelling(from: string): void {
  ensureLoaded()
  const key = normalizeFrom(from)
  if (!Object.hasOwn(dict, key)) return
  const next = { ...dict }
  delete next[key]
  commit(next)
}

export function clearDict(): void {
  commit({})
}

export function subscribeDict(l: () => void): () => void {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

export function useSpellingDict(): SpellingDict {
  return useSyncExternalStore(subscribeDict, getDict, getDict)
}

/** Test hook: forget the in-memory copy so the next read reloads from storage. */
export function resetDictForTests(): void {
  dict = Object.freeze({})
  loaded = false
}
