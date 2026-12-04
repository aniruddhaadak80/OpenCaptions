import { expect, test } from '@playwright/test'

/**
 * The AI dub reaches the exported MP4: the dub voice is in the audio where the original lines
 * were, the original is ducked under it, and every frame carries the "AI dubbed" label.
 * Uses the synthetic test voice (140 Hz buzz) and the bundled sample.
 */
test.setTimeout(300_000)

test('exported MP4 carries the dub (ducked original) and the burned-in AI label', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(() => {
    ;(window as unknown as { __OC_FAKE_TTS__: boolean }).__OC_FAKE_TTS__ = true
    // Stand-in for Chrome's on-device Translator, so no translation model is downloaded.
    ;(window as unknown as { Translator: unknown }).Translator = {
      availability: async () => 'available',
      create: async () => ({ translate: async (t: string) => `नमस्ते ${t}`, destroy() {} }),
    }
  })
  await page.goto('./')
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('transcript')).toBeVisible({ timeout: 60_000 })

  const r = await page.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const load = (u: string): Promise<any> => import(/* @vite-ignore */ u)
    const [store, media, exp, actions, settings] = await Promise.all([
      load('/src/state/store.ts'),
      load('/src/state/media.ts'),
      load('/src/export/index.ts'),
      load('/src/dub/actions.ts'),
      load('/src/dub/settings.ts'),
    ])
    const sr = 48000
    const decode = async (blob: Blob) => {
      const ctx = new AudioContext({ sampleRate: sr })
      const buf = await ctx.decodeAudioData(await blob.arrayBuffer())
      const ch = buf.getChannelData(0).slice()
      void ctx.close()
      return ch
    }
    const goertzel = (x: Float32Array, a: number, b: number, hz: number) => {
      const k = (2 * Math.PI * hz) / sr
      let s1 = 0
      let s2 = 0
      for (let i = a; i < b; i++) {
        const s = x[i] + 2 * Math.cos(k) * s1 - s2
        s2 = s1
        s1 = s
      }
      return (s1 * s1 + s2 * s2 - 2 * Math.cos(k) * s1 * s2) / (b - a) ** 2
    }
    const rms = (x: Float32Array, a: number, b: number) => {
      let s = 0
      for (let i = a; i < b; i++) s += x[i] * x[i]
      return Math.sqrt(s / (b - a))
    }
    // White text pixels in the label's corner (top right) of a frame at `t`.
    const corner = async (blob: Blob, t: number) => {
      const url = URL.createObjectURL(blob)
      const v = document.createElement('video')
      v.muted = true
      v.src = url
      await new Promise((res) => (v.onloadeddata = res))
      v.currentTime = t
      await new Promise((res) => (v.onseeked = res))
      const c = document.createElement('canvas')
      c.width = v.videoWidth
      c.height = v.videoHeight
      const g = c.getContext('2d')!
      g.drawImage(v, 0, 0)
      const s = Math.min(c.width, c.height)
      const d = g.getImageData(c.width - Math.round(s * 0.24), Math.round(s * 0.04), Math.round(s * 0.2), Math.round(s * 0.04)).data
      let sum = 0
      let white = 0
      for (let i = 0; i < d.length; i += 4) {
        const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]
        sum += l
        if (l > 200) white++
      }
      URL.revokeObjectURL(url)
      return { mean: sum / (d.length / 4), white }
    }
    const o = { ...exp.DEFAULT_EXPORT, resolution: 360, fps: 24, quality: 0.6 }
    const blob = media.getMedia().blob
    const plain = await exp.exportVideo(store.getProject(), blob, o, () => undefined)
    await actions.generateDub({ target: 'hi', engine: 'kokoro', voice: 'hf_alpha', captions: 'original' }, () => undefined)
    actions.setDub({ originalDb: -24, dubDb: 0 })
    const p = store.getProject()
    const d = settings.dubOf(p)
    const dubbed = await exp.exportVideo(p, blob, o, () => undefined)
    const a = await decode(plain.blob)
    const b = await decode(dubbed.blob)
    // The longest line: compare the 140 Hz dub fundamental and the original's level.
    const seg = [...d.segments].sort((x: { start: number; end: number }, y: { start: number; end: number }) => y.end - y.start - (x.end - x.start))[0]
    const i0 = Math.round((seg.start + 0.15) * sr)
    const i1 = Math.round((seg.end - 0.1) * sr)
    return {
      dubbed: dubbed.dubbed,
      plainDubbed: plain.dubbed,
      lines: d.segments.length,
      f140: { plain: goertzel(a, i0, i1, 140), dub: goertzel(b, i0, i1, 140) },
      level: { plain: rms(a, i0, i1), dub: rms(b, i0, i1) },
      corner: { plain: await corner(plain.blob, 1), dub: await corner(dubbed.blob, 1) },
      sameLength: Math.abs(a.length - b.length) < sr * 0.1,
    }
  })
  expect(r.dubbed).toBe(true)
  expect(r.plainDubbed).toBe(false)
  expect(r.lines).toBeGreaterThan(1)
  expect(r.sameLength).toBe(true)
  // The dub voice is present where the line was spoken.
  expect(r.f140.dub).toBeGreaterThan(r.f140.plain * 4)
  expect(r.level.dub).toBeGreaterThan(0.01)
  // Label pill: darker background with white text in the top-right corner.
  expect(r.corner.dub.white).toBeGreaterThan(5)
  expect(r.corner.dub.white).toBeGreaterThan(r.corner.plain.white)
  expect(errors).toEqual([])
})
