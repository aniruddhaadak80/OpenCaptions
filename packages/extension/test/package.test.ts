import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { inflateRawSync } from 'node:zlib'
import { resolve } from 'node:path'
import { BUNDLED_FONTS, POPUP_FONTS, fontsFor } from '../src/shared/fonts'
import { PRESETS } from '../../../src/captions/presets'
import { zip } from '../scripts/zip.mjs'

const root = resolve(import.meta.dirname, '..')
const manifest = JSON.parse(readFileSync(resolve(root, 'manifest.json'), 'utf8'))

describe('manifest', () => {
  it('asks for the minimum: no host permissions, no static content scripts, no web-accessible files', () => {
    expect(manifest.manifest_version).toBe(3)
    expect([...manifest.permissions].sort()).toEqual(['activeTab', 'offscreen', 'scripting', 'storage', 'tabCapture'])
    expect(manifest.host_permissions).toBeUndefined()
    expect(manifest.optional_host_permissions).toBeUndefined()
    expect(manifest.content_scripts).toBeUndefined()
    expect(manifest.web_accessible_resources).toBeUndefined()
    expect(manifest.externally_connectable).toBeUndefined()
  })
  it('has a strict CSP with no remote or eval-able code', () => {
    const csp: string = manifest.content_security_policy.extension_pages
    const script = csp.split(';').map((d) => d.trim()).find((d) => d.startsWith('script-src'))
    expect(script).toBe("script-src 'self' 'wasm-unsafe-eval'")
    expect(csp).not.toMatch(/'unsafe-eval'|'unsafe-inline'|\bhttp:|[\s;]\*[\s;]/)
    expect(csp).toContain("object-src 'none'")
    // Model weights are data, fetched only from the Hugging Face hub.
    const connect = csp.split(';').map((d) => d.trim()).find((d) => d.startsWith('connect-src'))
    expect(connect).toBe("connect-src 'self' https://huggingface.co https://*.huggingface.co https://*.hf.co")
  })
  it('uses localised strings that exist', () => {
    expect(manifest.name).toBe('__MSG_extName__')
    expect(manifest.default_locale).toBe('en')
    for (const size of Object.keys(manifest.icons)) expect(existsSync(resolve(root, 'public', manifest.icons[size])), size).toBe(true)
  })
})

describe('bundled fonts', () => {
  it('exist in node_modules', () => {
    for (const f of [...BUNDLED_FONTS, ...POPUP_FONTS]) expect(existsSync(resolve(root, '../../node_modules', f.source)), f.source).toBe(true)
  })
  it('cover every caption style font', () => {
    for (const p of PRESETS) expect(BUNDLED_FONTS.some((f) => f.family === p.font.family), p.font.family).toBe(true)
  })
  it('picks the closest weight and always adds the Bengali and Devanagari fallbacks', () => {
    const picked = fontsFor('Montserrat', 850)
    expect(picked.map((f) => f.family)).toEqual(['Montserrat', 'Noto Sans Bengali', 'Noto Sans Devanagari'])
    expect(['800', '900']).toContain(picked[0].weight)
    expect(fontsFor('Geist Variable', 650)[0].weight).toBe('100 900')
    expect(fontsFor('Unknown', 400).map((f) => f.family)).toEqual(['Noto Sans Bengali', 'Noto Sans Devanagari'])
  })
})

/** Read a zip back with a minimal central-directory parser. */
function unzip(buf: Buffer): Record<string, Buffer> {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  const count = buf.readUInt16LE(end + 10)
  let p = buf.readUInt32LE(end + 16)
  const out: Record<string, Buffer> = {}
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(p + 10)
    const size = buf.readUInt32LE(p + 20)
    const nameLen = buf.readUInt16LE(p + 28)
    const local = buf.readUInt32LE(p + 42)
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen)
    const lNameLen = buf.readUInt16LE(local + 26)
    const body = buf.subarray(local + 30 + lNameLen, local + 30 + lNameLen + size)
    out[name] = method === 8 ? inflateRawSync(body) : Buffer.from(body)
    p += 46 + nameLen
  }
  return out
}

describe('zip writer', () => {
  const files = [
    { name: 'manifest.json', data: Buffer.from('{"a":1}') },
    { name: '_locales/bn/messages.json', data: Buffer.from('{"x":{"message":"বাংলা"}}'.repeat(50)) },
    { name: 'icons/icon.png', data: Buffer.from([0x89, 0x50, 0x4e, 0x47]) },
  ]
  it('round-trips files and is deterministic', () => {
    const a: Buffer = zip(files)
    expect(Buffer.compare(a, zip(files))).toBe(0)
    const back = unzip(a)
    for (const f of files) expect(back[f.name]?.equals(f.data), f.name).toBe(true)
  })
  it('is readable by the system unzip when present', () => {
    let hasUnzip = true
    try {
      execFileSync('unzip', ['-v'], { stdio: 'ignore' })
    } catch {
      hasUnzip = false
    }
    if (!hasUnzip) return
    const tmp = resolve(import.meta.dirname, '../dist/test.zip')
    mkdirSync(resolve(import.meta.dirname, '../dist'), { recursive: true })
    writeFileSync(tmp, zip(files))
    const out = execFileSync('unzip', ['-t', tmp]).toString()
    expect(out).toMatch(/No errors detected/)
  })
})
