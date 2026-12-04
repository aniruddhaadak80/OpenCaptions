import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { readScript } from '../src/script'

const dir = mkdtempSync(join(tmpdir(), 'oc-script-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('readScript', () => {
  it('reads a UTF-8 script through one file handle', async () => {
    const p = join(dir, 'bn.txt')
    writeFileSync(p, 'আজকে আমরা কলকাতা যাচ্ছি\nनमस्ते दोस्तों\n')
    expect(await readScript(p)).toBe('আজকে আমরা কলকাতা যাচ্ছি\nनमस्ते दोस्तों\n')
  })

  it('reads an empty file and a file larger than one read chunk', async () => {
    const empty = join(dir, 'empty.txt')
    writeFileSync(empty, '')
    expect(await readScript(empty)).toBe('')
    const big = join(dir, 'big.txt')
    const text = 'word '.repeat(60_000) // 300 KB
    writeFileSync(big, text)
    expect(await readScript(big)).toBe(text)
  })

  it('accepts exactly 4 MB and rejects anything larger', async () => {
    const max = join(dir, 'max.txt')
    writeFileSync(max, Buffer.alloc(4 * 1024 * 1024, 0x61))
    expect((await readScript(max)).length).toBe(4 * 1024 * 1024)
    const over = join(dir, 'over.txt')
    writeFileSync(over, Buffer.alloc(4 * 1024 * 1024 + 1, 0x61))
    await expect(readScript(over)).rejects.toThrow(/larger than 4 MB/)
  })

  it('rejects a missing file', async () => {
    await expect(readScript(join(dir, 'missing.txt'))).rejects.toThrow()
  })
})
