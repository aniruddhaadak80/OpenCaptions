import { expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'

/**
 * Long-export plumbing on the dev server: an export streamed to disk (OPFS) instead of memory
 * must produce the same valid MP4 (video + audio) as the in-memory path, from the worker.
 */
test.setTimeout(300_000)

test('streamed export writes a valid MP4 through OPFS from the worker', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('./')
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('transcript')).toBeVisible({ timeout: 60_000 })
  const out = await page.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const load = (u: string): Promise<any> => import(/* @vite-ignore */ u)
    const [store, media, exp] = await Promise.all([load('/src/state/store.ts'), load('/src/state/media.ts'), load('/src/export/index.ts')])
    const p = store.getProject()
    const project = { ...p, autoCuts: [{ start: 3, end: p.media.duration }] }
    const r = await exp.exportVideo(project, media.getMedia().blob, { ...exp.DEFAULT_EXPORT, resolution: 720, stream: true }, () => undefined)
    // The OPFS file is still there for the download; another export would replace it.
    const root = await navigator.storage.getDirectory()
    const names: string[] = []
    for await (const [name] of (root as unknown as { entries(): AsyncIterable<[string, unknown]> }).entries()) names.push(name)
    const bytes = new Uint8Array(await r.blob.arrayBuffer())
    let bin = ''
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return { b64: btoa(bin), codecs: r.codecs as string, worker: r.worker as boolean, isFile: r.blob instanceof File, mime: r.blob.type as string, names }
  })
  expect(out.worker).toBe(true)
  expect(out.codecs).toContain('streamed to disk')
  expect(out.mime).toBe('video/mp4')
  expect(out.names.some((n) => /^oc-export-.*\.mp4$/.test(n))).toBe(true)
  const path = test.info().outputPath('streamed.mp4')
  writeFileSync(path, Buffer.from(out.b64, 'base64'))
  const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', path], { encoding: 'utf8' }))
  const types = info.streams.map((s: { codec_type: string }) => s.codec_type).sort()
  expect(types).toEqual(['audio', 'video'])
  expect(Number(info.format.duration)).toBeGreaterThan(2.5)
  expect(Number(info.format.duration)).toBeLessThan(3.5)
  // Every frame decodes (the index written at the end of a streamed MP4 is complete).
  execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', path, '-f', 'null', '-'])
  expect(errors).toEqual([])
})
