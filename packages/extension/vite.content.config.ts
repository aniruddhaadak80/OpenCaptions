import { resolve } from 'node:path'
import { defineConfig } from 'vite'

/** The content script as a single self-contained IIFE (no imports, no chunks). */
const here = import.meta.dirname
export default defineConfig({
  publicDir: false,
  build: {
    outDir: resolve(here, 'dist/unpacked'),
    emptyOutDir: false,
    target: 'es2022',
    lib: { entry: resolve(here, 'src/content/content.ts'), formats: ['iife'], name: 'OpenCaptionsOverlay', fileName: () => 'content.js' },
  },
})
