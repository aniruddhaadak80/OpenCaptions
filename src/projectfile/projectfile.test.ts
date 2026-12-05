// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { deflateSync } from 'fflate'
import { createProject, type Project } from '../state/project'
import { DEFAULT_MULTICAM, DEFAULT_SPEAKERS } from '../speakers/types'
import { CURRENT_VERSION, FORMAT_ID, readProjectFile, saveProjectFile } from './index'
import { detectVersion, migrate } from './migrate'
import { conform, jsonSafe, validateProject } from './schema'
import { crc32, isSafeEntryName, readZip, safeSegment, writeZip, ZipError } from './zip'

function sampleProject(): Project {
  const p = createProject({ name: 'clip.mp4', type: 'video/mp4', size: 1234, width: 1080, height: 1920, duration: 12.5 }, 'My clip')
  p.id = 'proj-1'
  p.language = 'bn'
  p.words = [
    { id: 'w0', text: 'আমি', start: 0.2, end: 0.6 },
    { id: 'w1', text: 'ভালো', start: 0.6, end: 1.1, cut: true },
    { id: 'w2', text: 'আছি', start: 1.1, end: 1.6, brk: 'split' },
  ]
  p.meta = { w0: { emphasis: true, emoji: '🔥' } }
  p.autoCuts = [{ start: 2, end: 2.5 }]
  p.brand = { ...p.brand, textColor: '#ffffff', scale: 1.2 }
  p.overlays = {
    stickers: [
      { id: 's1', content: '🚀', x: 0.5, y: 0.3, size: 0.2, start: 0, end: null, animation: 'pop' },
      { id: 's2', content: '🔥', x: 0.3, y: 0.3, size: 0.2, start: 0, end: 2, animation: 'pop', lottie: 'noto:1f525', speed: 1.5, loop: false, flip: true, rotate: 15 },
      { id: 's3', content: '✨', x: 0.6, y: 0.6, size: 0.2, start: 1, end: 3, animation: 'pop', lottie: 'lottie:box1' },
    ],
    progress: { enabled: true, position: 'top', color: '#FACC15', track: '', thickness: 0.01 },
    title: { enabled: false, text: '', look: 'pill', y: 0.16, color: '#111', background: '#FACC15', duration: 0 },
    lottie: [{ id: 'box1', name: 'box', json: '{"v":"5.7.0","fr":30,"ip":0,"op":30,"w":10,"h":10,"layers":[]}', fr: 30, ip: 0, op: 30, w: 10, h: 10 }],
    autoEmoji: 'on',
    animatedEmoji: true,
  }
  p.broll = {
    assets: [{ id: 'a1', name: 'cat.png', kind: 'image', mime: 'image/png', width: 10, height: 10, duration: 0 }],
    clips: [{ id: 'c1', assetId: 'a1', start: 1, end: 2, mode: 'full', transition: 'fade', kenBurns: true, x: 0.5, y: 0.5, w: 0.4 }],
  }
  p.censor = { enabled: true, mode: 'bleep', overrides: { w1: true } }
  return p
}

const bytes = (n: number, seed = 1) => {
  const b = new Uint8Array(n)
  for (let i = 0; i < n; i++) b[i] = (i * 31 + seed) & 0xff
  return b
}

/** Hand-build a ZIP with arbitrary (possibly malicious) headers for the reader tests. */
function rawZip(files: { name: string; data: Uint8Array; method?: 0 | 8; usize?: number; crc?: number; offsetOverride?: number }[]): Blob {
  const enc = new TextEncoder()
  const parts: Uint8Array[] = []
  const cds: Uint8Array[] = []
  let off = 0
  for (const f of files) {
    const name = enc.encode(f.name)
    const body = f.method === 8 ? deflateSync(f.data) : f.data
    const lh = new DataView(new ArrayBuffer(30))
    lh.setUint32(0, 0x04034b50, true)
    lh.setUint16(4, 20, true)
    lh.setUint16(8, f.method ?? 0, true)
    lh.setUint32(14, f.crc ?? crc32(f.data), true)
    lh.setUint32(18, body.length, true)
    lh.setUint32(22, f.usize ?? f.data.length, true)
    lh.setUint16(26, name.length, true)
    parts.push(new Uint8Array(lh.buffer), name, body)
    const cd = new DataView(new ArrayBuffer(46))
    cd.setUint32(0, 0x02014b50, true)
    cd.setUint16(10, f.method ?? 0, true)
    cd.setUint32(16, f.crc ?? crc32(f.data), true)
    cd.setUint32(20, body.length, true)
    cd.setUint32(24, f.usize ?? f.data.length, true)
    cd.setUint16(28, name.length, true)
    cd.setUint32(42, f.offsetOverride ?? off, true)
    cds.push(new Uint8Array(cd.buffer), name)
    off += 30 + name.length + body.length
  }
  const cdSize = cds.reduce((s, c) => s + c.length, 0)
  const eocd = new DataView(new ArrayBuffer(22))
  eocd.setUint32(0, 0x06054b50, true)
  eocd.setUint16(8, files.length, true)
  eocd.setUint16(10, files.length, true)
  eocd.setUint32(12, cdSize, true)
  eocd.setUint32(16, off, true)
  return new Blob([...parts, ...cds, new Uint8Array(eocd.buffer)] as BlobPart[])
}

const manifestBytes = (project: unknown, extra: Record<string, unknown> = {}) =>
  new TextEncoder().encode(JSON.stringify({ format: FORMAT_ID, version: CURRENT_VERSION, project, files: { assets: [] }, ...extra }))

describe('zip', () => {
  it('round-trips stored and deflated entries', async () => {
    const big = bytes(300_000)
    const zip = await writeZip([
      { name: 'project.json', data: new TextEncoder().encode('{"a":1}'), compress: true },
      { name: 'media/video.mp4', data: new Blob([big]) },
    ])
    const entries = await readZip(zip)
    expect([...entries.keys()]).toEqual(['project.json', 'media/video.mp4'])
    const media = entries.get('media/video.mp4')!
    expect(media.method).toBe(0)
    expect(new Uint8Array(await media.raw.arrayBuffer())).toEqual(big)
    expect(entries.get('project.json')!.method).toBe(8)
  })

  it('accepts only plain relative names', () => {
    for (const bad of ['../evil', 'media/../../evil', '/etc/passwd', 'C:/x', 'media\\x', 'a/b/c/d', '', 'media/.hidden', 'x\u0000y', 'media/..']) {
      expect(isSafeEntryName(bad), bad).toBe(false)
    }
    for (const ok of ['project.json', 'media/My-clip.mp4', 'assets/a1.png', 'thumb.jpg']) expect(isSafeEntryName(ok), ok).toBe(true)
    expect(safeSegment('../../ভিডিও clip?.MP4')).toBe('clip.mp4')
    expect(isSafeEntryName(`media/${safeSegment('../../ভিডিও clip?.MP4')}`)).toBe(true)
  })
})

describe('.ocproj round trip', () => {
  it('saves and re-opens a project with its video, music, B-roll and thumbnail', async () => {
    const p = sampleProject()
    const media = new Blob([bytes(50_000, 7)], { type: 'video/mp4' })
    const asset = new Blob([bytes(900, 3)], { type: 'image/png' })
    const file = await saveProjectFile(p, { media, assets: { a1: asset }, thumb: new Blob([bytes(10)], { type: 'image/jpeg' }), aiVoice: true })
    const back = await readProjectFile(file)
    expect(back.project).toEqual(p)
    expect(back.sourceVersion).toBe(CURRENT_VERSION)
    expect(back.provenance.aiVoice).toBe(true)
    expect(new Uint8Array(await back.media!.arrayBuffer())).toEqual(new Uint8Array(await media.arrayBuffer()))
    expect(back.media!.type).toBe('video/mp4')
    expect(back.assets.a1.size).toBe(900)
    expect(back.thumb?.size).toBe(10)
  })

  it('keeps speakers, script flags and the multicam second camera', async () => {
    const p = sampleProject()
    p.words = p.words.map((w, i) => ({ ...w, speaker: i ? 'S2' : 'S1', ...(i === 2 ? { script: 'adlib' as const } : {}) }))
    p.speakers = { ...DEFAULT_SPEAKERS, multicam: { ...DEFAULT_MULTICAM, enabled: true, camB: { assetId: 'camb', name: 'cam-b.mp4', width: 1920, height: 1080, duration: 12, offset: 0.8, confidence: 0.9 } } }
    const camB = new Blob([bytes(700, 5)], { type: 'video/mp4' })
    const back = await readProjectFile(await saveProjectFile(p, { assets: { camb: camB } }))
    expect(back.project).toEqual(p)
    expect(back.assets.camb.size).toBe(700)
    expect(back.assets.camb.type).toBe('video/mp4')
  })

  it('saves without media (captions-only project)', async () => {
    const p = sampleProject()
    const back = await readProjectFile(await saveProjectFile(p))
    expect(back.media).toBeNull()
    expect(back.project.words).toHaveLength(3)
  })

  it('opens a bare project .json (format v0)', async () => {
    const p = sampleProject()
    const back = await readProjectFile(new Blob([JSON.stringify(p)]))
    expect(back.sourceVersion).toBe(0)
    expect(back.project).toEqual(p)
  })
})

describe('malicious project files', () => {
  const ok = sampleProject()

  it('rejects zip-slip paths', async () => {
    const zip = rawZip([
      { name: 'project.json', data: manifestBytes(ok) },
      { name: '../../evil.sh', data: bytes(10) },
    ])
    await expect(readProjectFile(zip)).rejects.toMatchObject({ code: 'unsafe-name' })
  })

  it('rejects a manifest that points outside its folder', async () => {
    const zip = rawZip([{ name: 'project.json', data: manifestBytes(ok, { files: { media: { path: '../x.mp4' }, assets: [] } }) }])
    // A path outside media/ is ignored, so no video is read from it.
    const back = await readProjectFile(zip)
    expect(back.media).toBeNull()
  })

  it('rejects zip bombs by ratio and by lying about the size', async () => {
    const zeros = new Uint8Array(4 * 1024 * 1024)
    await expect(readProjectFile(rawZip([{ name: 'project.json', data: zeros, method: 8 }]))).rejects.toMatchObject({ code: 'bomb' })
    const json = manifestBytes(ok)
    const lying = rawZip([{ name: 'project.json', data: json, method: 8, usize: 10 }])
    await expect(readProjectFile(lying)).rejects.toMatchObject({ code: 'bomb' })
  })

  it('rejects overlapping entries, bad checksums, duplicates and non-zips', async () => {
    const json = manifestBytes(ok)
    await expect(readProjectFile(rawZip([{ name: 'project.json', data: json }, { name: 'media/a.mp4', data: json, offsetOverride: 0 }]))).rejects.toBeInstanceOf(
      ZipError,
    )
    await expect(readProjectFile(rawZip([{ name: 'project.json', data: json, crc: 1234 }]))).rejects.toMatchObject({ code: 'corrupt' })
    await expect(readProjectFile(rawZip([{ name: 'project.json', data: json }, { name: 'project.json', data: json }]))).rejects.toMatchObject({
      code: 'corrupt',
    })
    await expect(readProjectFile(new Blob(['PK not really a zip at all, just text']))).rejects.toMatchObject({ code: 'not-zip' })
  })

  it('rejects oversized archives and too many entries', async () => {
    const huge = { size: 3 * 1024 ** 3, slice: () => new Blob([]) } as unknown as Blob
    await expect(readZip(huge)).rejects.toMatchObject({ code: 'too-large' })
    const many = rawZip(Array.from({ length: 300 }, (_, i) => ({ name: `assets/f${i}.bin`, data: bytes(2) })))
    await expect(readProjectFile(many)).rejects.toMatchObject({ code: 'too-many' })
  })

  it('rejects invalid project data and strips prototype pollution', async () => {
    const bad = { ...ok, words: [{ id: 'w0', text: 'x', start: 'soon', end: 1 }] }
    await expect(readProjectFile(new Blob([JSON.stringify(bad)]))).rejects.toMatchObject({ code: 'invalid' })
    const polluted = JSON.parse(JSON.stringify(ok).replace('"brand":{', '"brand":{"__proto__":{"polluted":true},'))
    polluted.extraFeature = { constructor: { prototype: { polluted: true } }, keep: 1 }
    const p = validateProject(polluted)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    expect(Object.prototype.hasOwnProperty.call(p.brand, '__proto__')).toBe(false)
    expect((p as unknown as Record<string, unknown>).extraFeature).toEqual({ keep: 1 })
  })

  it('falls back to defaults for wrong types in feature settings', () => {
    const raw = JSON.parse(JSON.stringify(ok))
    raw.brand.scale = 'huge'
    raw.reframe = { aspect: '3:2', zoom: 'x' }
    raw.audio = { denoise: { enabled: 'yes', strength: 0.5 } }
    raw.overlays.stickers = [{ id: 's', content: '<img src=x onerror=alert(1)>', x: 0, y: 0, size: 9, start: 0, end: null, animation: 'pop' }]
    const p = validateProject(raw)
    expect(p.brand.scale).toBe(1)
    expect(p.reframe.aspect).toBe('9:16')
    expect(p.reframe.zoom).toBe(1)
    expect(p.audio?.denoise).toEqual({ enabled: false, strength: 0.5 })
    expect(p.overlays?.stickers).toEqual([])
  })

  it('drops malformed animated-sticker keys and Lottie assets', () => {
    const raw = JSON.parse(JSON.stringify(ok))
    raw.overlays.stickers = [{ id: 's', content: '🔥', x: 0, y: 0, size: 0.2, start: 0, end: null, animation: 'pop', lottie: 'https://evil.example/x.json' }]
    raw.overlays.lottie = [{ id: '../x', name: 'x', json: '{}', fr: 30, ip: 0, op: 1, w: 1, h: 1 }]
    const p = validateProject(raw)
    expect(p.overlays?.stickers).toEqual([])
    expect(p.overlays?.lottie).toEqual([])
  })

  it('refuses files from a newer version', async () => {
    const file = rawZip([{ name: 'project.json', data: new TextEncoder().encode(JSON.stringify({ format: FORMAT_ID, version: 99, project: ok })) }])
    await expect(readProjectFile(file)).rejects.toMatchObject({ code: 'newer-version' })
  })
})

describe('migrations', () => {
  it('detects versions', () => {
    expect(detectVersion({ id: 'x', words: [] })).toBe(0)
    expect(detectVersion({ format: FORMAT_ID, version: 1 })).toBe(1)
    expect(() => detectVersion({ hello: 1 })).toThrow(/not an OpenCaptions project/)
    expect(() => detectVersion([])).toThrow()
    expect(() => detectVersion({ format: FORMAT_ID, version: 1.5 })).toThrow()
  })

  it('v0 → current wraps a bare project', () => {
    const m = migrate({ id: 'x', words: [], updatedAt: 0 })
    expect(m).toMatchObject({ format: FORMAT_ID, version: CURRENT_VERSION, files: { assets: [] }, provenance: { aiVoice: false } })
  })

  it('v1 → v2 adds provenance from a dub setting', async () => {
    const p = { ...sampleProject(), dub: { enabled: true, lang: 'hi' } }
    const v1 = { format: FORMAT_ID, version: 1, generator: 'OpenCaptions', savedAt: '2026-01-01T00:00:00.000Z', project: p, files: { assets: [] } }
    expect(migrate(v1)).toMatchObject({ version: 2, provenance: { aiVoice: true } })
    const back = await readProjectFile(rawZip([{ name: 'project.json', data: new TextEncoder().encode(JSON.stringify(v1)), method: 8 }]))
    expect(back.sourceVersion).toBe(1)
    expect(back.provenance.aiVoice).toBe(true)
    expect((back.project as unknown as { dub: unknown }).dub).toEqual({ enabled: true, lang: 'hi' })
  })
})

describe('schema helpers', () => {
  it('jsonSafe drops non-JSON values and caps depth', () => {
    let deep: Record<string, unknown> = {}
    const root = deep
    for (let i = 0; i < 30; i++) deep = (deep.n = {}) as Record<string, unknown>
    expect(JSON.stringify(jsonSafe(root)).length).toBeLessThan(200)
    expect(jsonSafe({ a: NaN, b: Infinity, c: () => 1, d: [1, undefined, 2] })).toEqual({ d: [1, 2] })
  })

  it('conform keeps the default shape', () => {
    expect(conform({ a: 1, b: { c: 'x' }, d: null as string | null }, { a: 'no', b: { c: 5 }, d: 'ok', e: 2 })).toEqual({ a: 1, b: { c: 'x' }, d: 'ok', e: 2 })
  })
})
