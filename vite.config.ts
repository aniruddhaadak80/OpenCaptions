/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

// BASE_PATH=/OpenCaptions/ for GitHub Pages, "/" (default) for Vercel / local.
const base = process.env.BASE_PATH ?? '/'

export default defineConfig({
  base,
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: null,
      includeAssets: ['favicon.svg', 'icon-192.png', 'icon-512.png'],
      manifest: {
        name: 'OpenCaptions',
        short_name: 'OpenCaptions',
        description: 'Free, open-source animated captions in your browser. No uploads, no sign-up, no watermark.',
        theme_color: '#0b0b10',
        background_color: '#0b0b10',
        display: 'standalone',
        start_url: base,
        scope: base,
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'favicon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,webmanifest,wav}'],
        maximumFileSizeToCacheInBytes: 30 * 1024 * 1024,
        navigateFallback: 'index.html',
        globIgnores: ['**/ort-wasm*', '**/ffmpeg-core*', '**/vision_wasm*', '**/sample/**'],
        runtimeCaching: [
          {
            // onnxruntime-web (~27 MB) is cached the first time captions are generated, not on install.
            urlPattern: ({ url }) => /\/assets\/ort-wasm[^/]*\.(wasm|mjs)$/.test(url.pathname),
            handler: 'CacheFirst',
            options: { cacheName: 'oc-runtime', expiration: { maxEntries: 6 } },
          },
          {
            // RNNoise noise-removal wasm (~110 kB): fetched the first time noise removal runs.
            urlPattern: ({ url }) => /\/assets\/rnnoise[^/]*\.wasm$/.test(url.pathname),
            handler: 'CacheFirst',
            options: { cacheName: 'oc-rnnoise', expiration: { maxEntries: 2 } },
          },
          {
            // Self-hosted ffmpeg.wasm core (~32 MB, single-threaded): only fetched when the export
            // falls back to ffmpeg, then cached for offline use.
            urlPattern: ({ url }) => /\/assets\/ffmpeg-core[^/]*\.(wasm|js)$/.test(url.pathname),
            handler: 'CacheFirst',
            options: { cacheName: 'oc-ffmpeg', expiration: { maxEntries: 4 } },
          },
          {
            // MediaPipe face detector runtime (~15 MB) + BlazeFace model: fetched on first auto-reframe, then offline.
            urlPattern: ({ url }) => /\/assets\/vision_wasm[^/]*\.(wasm|js)$/.test(url.pathname) || url.pathname.endsWith('.tflite'),
            handler: 'CacheFirst',
            options: { cacheName: 'oc-vision', expiration: { maxEntries: 6 } },
          },
          {
            urlPattern: ({ url }) => url.pathname.includes('/sample/'),
            handler: 'CacheFirst',
            options: { cacheName: 'oc-sample', expiration: { maxEntries: 4 } },
          },
          {
            // Whisper model weights from the Hugging Face hub: cache-first so the app works offline after first use.
            urlPattern: /^https:\/\/(huggingface\.co|cdn-lfs.*\.hf\.co|.*\.hf\.co)\//,
            handler: 'CacheFirst',
            options: {
              cacheName: 'oc-models',
              expiration: { maxEntries: 60, maxAgeSeconds: 60 * 60 * 24 * 90 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: /^https:\/\/(cdn\.jsdelivr\.net|fonts\.(googleapis|gstatic)\.com)\//,
            handler: 'CacheFirst',
            options: {
              cacheName: 'oc-cdn',
              expiration: { maxEntries: 80, maxAgeSeconds: 60 * 60 * 24 * 90 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
  ],
  worker: { format: 'es' },
  // ffmpeg.wasm and its core must not be pre-bundled: the class spawns its worker via new URL(import.meta.url).
  optimizeDeps: { exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/core'] },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
  test: {
    environment: 'jsdom',
    globals: false,
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['src/test-setup.ts'],
  },
})
