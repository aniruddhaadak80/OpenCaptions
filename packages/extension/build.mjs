// Build the unpacked extension into dist/unpacked and pack it as dist/opencaptions-extension-<version>.zip.
// The zip is a build artifact for manual install or a later store upload; nothing is published.
import { build } from 'vite'
import { zip } from './scripts/zip.mjs'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const unpacked = resolve(here, 'dist/unpacked')

await build({ configFile: resolve(here, 'vite.config.ts'), logLevel: 'warn' })
await build({ configFile: resolve(here, 'vite.content.config.ts'), logLevel: 'warn' })

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })
}

const manifest = JSON.parse(readFileSync(join(unpacked, 'manifest.json'), 'utf8'))
const files = walk(unpacked)
  .map((p) => ({ name: relative(unpacked, p).split(sep).join('/'), data: readFileSync(p) }))
  .sort((a, b) => (a.name < b.name ? -1 : 1))
const out = resolve(here, `dist/opencaptions-extension-${manifest.version}.zip`)
writeFileSync(out, zip(files))
console.log(`built ${relative(process.cwd(), unpacked)} (${files.length} files) and ${relative(process.cwd(), out)} (${(statSync(out).size / 1e6).toFixed(1)} MB)`)
