import { test as base, chromium, type BrowserContext, type Worker } from '@playwright/test'
import { existsSync, readdirSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { resolve } from 'node:path'

export const UNPACKED = resolve(import.meta.dirname, '../dist/unpacked')

/** A plain page with a video-sized box, served from localhost (content scripts need http(s)). */
const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Lecture fixture</title>
<style>body{margin:0;background:#f4f4f5;font:16px system-ui}main{padding:40px}
video{display:block;width:800px;height:450px;background:#1f2937}</style></head>
<body><main><h1>Graph theory, lecture 3</h1><video id="v" muted playsinline></video><p>Below the video.</p></main></body></html>`

export function workerFile(): string {
  const f = readdirSync(resolve(UNPACKED, 'assets')).find((n) => /^worker-.*\.js$/.test(n))
  if (!f) throw new Error('engine worker not found in the build')
  return `assets/${f}`
}

export const test = base.extend<{ uiLang: string; context: BrowserContext; extensionId: string; sw: Worker; pageUrl: string }>({
  uiLang: ['en-US', { option: true }],
  context: async ({ uiLang }, provide) => {
    if (!existsSync(resolve(UNPACKED, 'manifest.json'))) throw new Error('Run `npm run build:extension` first')
    // Extensions need full Chromium (not the headless shell): Playwright's `chromium` channel, or a
    // local build via PW_CHROMIUM_PATH. Branded Chrome 137+ ignores --load-extension.
    const executablePath = process.env.PW_CHROMIUM_PATH
    const context = await chromium.launchPersistentContext('', {
      ...(executablePath ? { executablePath } : { channel: 'chromium' }),
      headless: true,
      viewport: { width: 1280, height: 800 },
      locale: uiLang,
      args: [`--disable-extensions-except=${UNPACKED}`, `--load-extension=${UNPACKED}`, '--disable-features=DisableLoadExtensionCommandLineSwitch', `--lang=${uiLang}`],
    })
    await provide(context)
    await context.close()
  },
  sw: async ({ context }, provide) => {
    let [sw] = context.serviceWorkers()
    if (!sw) sw = await context.waitForEvent('serviceworker')
    await provide(sw)
  },
  extensionId: async ({ sw }, provide) => {
    await provide(new URL(sw.url()).host)
  },
  // eslint-disable-next-line no-empty-pattern
  pageUrl: async ({}, provide) => {
    const server: Server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "font-src 'none'" })
      res.end(PAGE)
    })
    const port = Number(process.env.EXT_E2E_PORT ?? 4497)
    await new Promise<void>((r) => server.listen(port, '127.0.0.1', r))
    await provide(`http://127.0.0.1:${port}/`)
    server.closeAllConnections()
    await new Promise((r) => server.close(r))
  },
})

export const expect = test.expect
