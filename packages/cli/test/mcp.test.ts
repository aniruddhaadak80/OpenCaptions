import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createServer, siblingPath } from '../src/mcp'
import { FIXTURE_TRANSCRIPT, fakeRunner, makeClip, probeJson } from './helpers'

let dir: string
let video: string
let client: Client
const runner = fakeRunner()
let factoryCalls = 0

beforeAll(async () => {
  ;({ dir, video } = makeClip())
  const server = createServer({
    runnerFactory: async () => {
      factoryCalls++
      return runner
    },
  })
  const [a, b] = InMemoryTransport.createLinkedPair()
  client = new Client({ name: 'test', version: '1.0.0' })
  await Promise.all([server.connect(a), client.connect(b)])
})
afterAll(async () => {
  await client?.close()
  rmSync(dir, { recursive: true, force: true })
})

type ToolResult = { isError?: boolean; content: { type: string; text: string }[] }
async function call(name: string, args: Record<string, unknown>) {
  const r = (await client.callTool({ name, arguments: args })) as ToolResult
  return { ...r, data: r.isError ? null : JSON.parse(r.content[0].text) }
}

describe('MCP server', () => {
  it('exposes the six tools with input schemas', async () => {
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name).sort()).toEqual(['caption_video', 'cut_silences', 'export_subtitles', 'find_clips', 'list_styles', 'transcribe'])
    const caption = tools.find((t) => t.name === 'caption_video')!
    expect(caption.inputSchema.required).toEqual(['input'])
    expect(Object.keys(caption.inputSchema.properties ?? {})).toEqual(expect.arrayContaining(['style', 'aspect', 'transcript', 'cut_bad_takes']))
  })

  it('list_styles', async () => {
    const r = await call('list_styles', { query: 'karaoke' })
    expect(r.data.count).toBeGreaterThan(0)
    expect(r.data.styles[0]).toHaveProperty('id')
  })

  it('transcribe saves a transcript next to the input and reuses the loaded model', async () => {
    const r = await call('transcribe', { input: video })
    expect(r.isError).toBeFalsy()
    expect(r.data).toMatchObject({ transcript: siblingPath(video, '.transcript.json'), words: 6, fillers: 1, language: 'en' })
    expect(existsSync(r.data.transcript)).toBe(true)
    await call('transcribe', { input: video, output: join(dir, 'again.json') })
    expect(factoryCalls).toBe(1)
  })

  it('export_subtitles returns content and honours cut flags', async () => {
    const r = await call('export_subtitles', { transcript: FIXTURE_TRANSCRIPT, format: 'srt' })
    expect(r.data.content).toContain('want to So')
    expect(r.data.content).toContain(' um ')
    const cut = await call('export_subtitles', { transcript: FIXTURE_TRANSCRIPT, format: 'vtt', cut_bad_takes: true, cut_fillers: true, output: join(dir, 'x.vtt') })
    expect(cut.data.content.match(/So/g)).toHaveLength(1)
    expect(cut.data.content).not.toContain('um')
    expect(existsSync(join(dir, 'x.vtt'))).toBe(true)
  })

  it('export_subtitles takes a script for exact spelling', async () => {
    const script = join(dir, 'mcp-script.txt')
    writeFileSync(script, 'So, today I want to show you THIS!')
    const r = await call('export_subtitles', { transcript: FIXTURE_TRANSCRIPT, format: 'srt', script })
    expect(r.isError, r.content[0]?.text).toBeFalsy()
    expect(r.data.content).toContain('THIS!')
    expect(r.data.content).toContain('um')
    const { tools } = await client.listTools()
    for (const name of ['transcribe', 'caption_video', 'export_subtitles']) expect(Object.keys(tools.find((t) => t.name === name)!.inputSchema.properties ?? {})).toContain('script')
  })

  it('cut_silences dry run returns the bad takes', async () => {
    const r = await call('cut_silences', { input: video, transcript: FIXTURE_TRANSCRIPT, dry_run: true })
    expect(r.data.stats).toMatchObject({ badTakes: 1, fillers: 1 })
    expect(r.data.badTakes[0].text).toBe('So today I want to')
    expect(r.data.output).toBeUndefined()
  })

  it('caption_video renders an MP4', async () => {
    const out = join(dir, 'mcp.mp4')
    const r = await call('caption_video', { input: video, transcript: FIXTURE_TRANSCRIPT, output: out, aspect: '1:1', resolution: 144, style: 'neon', cut_bad_takes: true })
    expect(r.isError, r.content[0].text).toBeFalsy()
    expect(r.data).toMatchObject({ width: 144, height: 144, style: 'neon' })
    expect(probeJson(out).streams.length).toBe(2)
  })

  it('find_clips', async () => {
    const r = await call('find_clips', { transcript: FIXTURE_TRANSCRIPT, min_sec: 1, max_sec: 4 })
    expect(r.data.count).toBeGreaterThan(0)
  })

  it('returns tool errors instead of throwing', async () => {
    const r = await call('caption_video', { input: video, transcript: FIXTURE_TRANSCRIPT, style: 'nope' })
    expect(r.isError).toBe(true)
    expect(r.content[0].text).toMatch(/Unknown style/)
    const missing = await call('find_clips', {})
    expect(missing.isError).toBe(true)
  })

  it('refuses outputs with the wrong file type, over an input, or outside OPENCAPTIONS_MCP_ROOT', async () => {
    const rc = join(dir, '.bashrc')
    const bad = await call('export_subtitles', { transcript: FIXTURE_TRANSCRIPT, format: 'srt', output: rc })
    expect(bad.isError).toBe(true)
    expect(bad.content[0].text).toMatch(/\.srt/)
    expect(existsSync(rc)).toBe(false)
    const over = await call('caption_video', { input: video, transcript: FIXTURE_TRANSCRIPT, output: video })
    expect(over.isError).toBe(true)
    expect(over.content[0].text).toMatch(/overwrite an input/)
    const notTranscript = await call('export_subtitles', { transcript: '/etc/hostname', format: 'srt' })
    expect(notTranscript.isError).toBe(true)
    expect(notTranscript.content[0].text).toMatch(/must be a/)

    const confined = createServer({ runnerFactory: async () => runner, root: dir })
    const [a, b] = InMemoryTransport.createLinkedPair()
    const c2 = new Client({ name: 'test2', version: '1.0.0' })
    await Promise.all([confined.connect(a), c2.connect(b)])
    const outside = (await c2.callTool({ name: 'export_subtitles', arguments: { transcript: FIXTURE_TRANSCRIPT, format: 'srt' } })) as ToolResult
    expect(outside.isError).toBe(true)
    expect(outside.content[0].text).toMatch(/OPENCAPTIONS_MCP_ROOT/)
    await c2.close()
  })
})
