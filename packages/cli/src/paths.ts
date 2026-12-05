/**
 * Path rules for the MCP server. Its tool arguments come from an AI agent, which may be steered
 * by text it read elsewhere (prompt injection), so paths are not trusted the way a typed CLI
 * argument is:
 * - outputs may only be written with the file types the tool produces (a subtitle export can
 *   never overwrite `~/.bashrc` or `~/.ssh/authorized_keys`), and never over an input;
 * - transcript and script inputs must have their expected file types, so the server cannot be
 *   used to read arbitrary files back through parser error messages;
 * - when OPENCAPTIONS_MCP_ROOT is set, every path must resolve inside that directory
 *   (symlinks included).
 */
import { realpathSync } from 'node:fs'
import { dirname, extname, isAbsolute, relative, resolve } from 'node:path'

export class PathPolicyError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PathPolicyError'
  }
}

export const MEDIA_OUTPUT_EXTS = ['.mp4', '.mov', '.m4v', '.mkv', '.webm', '.m4a', '.mp3', '.wav', '.aac', '.ogg', '.opus', '.flac'] as const
export const SUBTITLE_OUTPUT_EXTS = ['.srt', '.vtt', '.ass', '.json'] as const
export const TRANSCRIPT_INPUT_EXTS = ['.json', '.srt', '.vtt'] as const
export const SCRIPT_INPUT_EXTS = ['.txt', '.md', '.text'] as const

/** The real path of `p`, or of its deepest existing ancestor joined with the rest. */
function realish(p: string): string {
  let cur = p
  const rest: string[] = []
  for (;;) {
    try {
      return resolve(realpathSync(cur), ...rest.reverse())
    } catch {
      const parent = dirname(cur)
      if (parent === cur) return p
      rest.push(cur.slice(parent.length).replace(/^[\\/]+/, ''))
      cur = parent
    }
  }
}

/** Whether `child` is `root` or inside it. */
export function isInside(root: string, child: string): boolean {
  const rel = relative(root, child)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

export interface PathPolicy {
  /** Absolute input path of one of `exts` (any type when omitted). */
  input(p: string, exts?: readonly string[]): string
  /** Absolute output path of one of `exts`, not equal to any of `inputs`. */
  output(p: string, exts: readonly string[], inputs?: readonly (string | undefined)[]): string
}

export function pathPolicy(cwd: string, root?: string): PathPolicy {
  const realRoot = root ? realish(resolve(cwd, root)) : null
  const check = (p: string, exts: readonly string[] | undefined, kind: string): string => {
    if (typeof p !== 'string' || p === '' || p.includes('\0')) throw new PathPolicyError(`Invalid ${kind.toLowerCase()} path`)
    const abs = resolve(cwd, p)
    if (exts && !exts.includes(extname(abs).toLowerCase())) throw new PathPolicyError(`${kind} must be a ${exts.join(' / ')} file`)
    if (realRoot && !isInside(realRoot, realish(abs))) throw new PathPolicyError(`${kind} must be inside OPENCAPTIONS_MCP_ROOT`)
    return abs
  }
  return {
    input: (p, exts) => check(p, exts, 'Input'),
    output: (p, exts, inputs = []) => {
      const abs = check(p, exts, 'Output')
      const real = realish(abs)
      for (const i of inputs) if (i && realish(resolve(cwd, i)) === real) throw new PathPolicyError('Output would overwrite an input file')
      return abs
    },
  }
}
