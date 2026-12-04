import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { describe, expect, it } from 'vitest'
import { runCli } from '../src/cli'
import { createServer } from '../src/mcp'
import { romanizeTranscript } from '../src/roman'
import { loadTranscript } from '../src/transcript'

const BANGLA = fileURLToPath(new URL('./fixtures/bangla.transcript.json', import.meta.url))

async function cli(args: string[]) {
  const out: string[] = []
  const err: string[] = []
  const code = await runCli(args, { stdout: (s) => out.push(s), stderr: (s) => err.push(s) })
  return { code, out: out.join(''), err: err.join('') }
}

describe('Roman-script captions in the CLI / MCP', () => {
  it('romanizeTranscript keeps ids and timings 1:1', async () => {
    const t = await loadTranscript(BANGLA)
    const r = romanizeTranscript(t)
    expect(r.words.map((w) => w.text)).toEqual(['ajke', 'amra', 'kolkata', 'jacchi,', 'kemon', 'acho?'])
    expect(r.words.map(({ id, start, end }) => [id, start, end])).toEqual(t.words.map(({ id, start, end }) => [id, start, end]))
    expect(r.language).toBe('bn')
  })

  it('export --roman writes Banglish subtitles', async () => {
    const native = await cli(['export', BANGLA, '-f', 'srt'])
    expect(native.out).toContain('আজকে')
    const roman = await cli(['export', BANGLA, '-f', 'srt', '--roman'])
    expect(roman.code).toBe(0)
    expect(roman.out).toContain('ajke')
    expect(roman.out).not.toMatch(/[\u0980-\u09ff]/)
  })

  it('accepts the hinglish model name and rejects unknown ones', async () => {
    expect((await cli(['--help'])).out).toContain('hinglish')
    const bad = await cli(['export', BANGLA, '-m', 'huge'])
    expect(bad.code).toBe(2)
  })

  it('export_subtitles takes roman: true', async () => {
    const server = createServer({ runnerFactory: async () => Promise.reject(new Error('no whisper in this test')) })
    const [a, b] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'test', version: '1.0.0' })
    await Promise.all([server.connect(a), client.connect(b)])
    try {
      const r = (await client.callTool({ name: 'export_subtitles', arguments: { transcript: BANGLA, format: 'vtt', roman: true } })) as { isError?: boolean; content: { text: string }[] }
      expect(r.isError).toBeFalsy()
      const content = JSON.parse(r.content[0].text).content as string
      expect(content).toContain('kolkata')
      expect(content).not.toMatch(/[\u0980-\u09ff]/)
    } finally {
      await client.close()
    }
  })
})
