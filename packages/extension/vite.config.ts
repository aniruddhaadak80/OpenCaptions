import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import { BUNDLED_FONTS, POPUP_FONTS } from './src/shared/fonts'
import { LOCALES, toChromeMessages } from './src/shared/i18n'

/**
 * Extension pages + service worker. The content script is built separately as one classic IIFE
 * (content scripts cannot be ES modules); see build.mjs.
 * - No modulepreload polyfill: it would be an inline script, which the extension CSP forbids.
 * - Fixed file names for background.js (the manifest points at it); hashed names for the rest.
 */
const here = import.meta.dirname
const pkg = JSON.parse(readFileSync(resolve(here, 'package.json'), 'utf8')) as { version: string }

/** Emit manifest.json (version from package.json), _locales/* and the bundled fonts. */
function extensionFiles(): Plugin {
  return {
    name: 'opencaptions-extension-files',
    apply: 'build',
    generateBundle() {
      const manifest = JSON.parse(readFileSync(resolve(here, 'manifest.json'), 'utf8'))
      manifest.version = pkg.version
      this.emitFile({ type: 'asset', fileName: 'manifest.json', source: JSON.stringify(manifest, null, 2) })
      for (const [lang, dict] of Object.entries(LOCALES)) {
        this.emitFile({ type: 'asset', fileName: `_locales/${lang}/messages.json`, source: JSON.stringify(toChromeMessages(dict), null, 2) })
      }
      for (const f of [...BUNDLED_FONTS, ...POPUP_FONTS]) this.emitFile({ type: 'asset', fileName: f.file, source: readFileSync(resolve(here, '../../node_modules', f.source)) })
    },
  }
}

export default defineConfig({
  plugins: [extensionFiles()],
  root: resolve(here, 'src'),
  base: '/',
  publicDir: resolve(here, 'public'),
  worker: { format: 'es' },
  build: {
    outDir: resolve(here, 'dist/unpacked'),
    emptyOutDir: true,
    target: 'es2022',
    modulePreload: { polyfill: false },
    chunkSizeWarningLimit: 4000,
    rollupOptions: {
      input: {
        popup: resolve(here, 'src/popup/popup.html'),
        offscreen: resolve(here, 'src/offscreen/offscreen.html'),
        background: resolve(here, 'src/background.ts'),
      },
      output: {
        entryFileNames: (chunk) => (chunk.name === 'background' ? 'background.js' : 'assets/[name]-[hash].js'),
      },
    },
  },
})
