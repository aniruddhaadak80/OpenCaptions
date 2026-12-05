# @opencaptions/extension

"Caption any video": the OpenCaptions Chrome extension (Manifest V3). Live, on-device captions over any video in a tab, in the editor's caption styles, with an optional translation line and SRT download.

```bash
npm run build:extension          # -> packages/extension/dist/unpacked + opencaptions-extension-<version>.zip
npm run test:extension:e2e       # Playwright with the unpacked extension (full Chromium needed)
```

Load `dist/unpacked` from `chrome://extensions` (Developer mode → Load unpacked).

| Path | What |
|---|---|
| `manifest.json` | Manifest template (version is filled in from package.json at build) |
| `src/background.ts` | Service worker: capture session, injection, message relay, session storage |
| `src/offscreen/` | Tab audio → 16 kHz → pause-aligned windows → `src/engine/worker.ts` (the app's Whisper worker) |
| `src/content/` | Overlay drawn with `src/render/captions.ts`, Translator API line, aria-live mirror |
| `src/popup/` | Settings, start/stop, SRT download, privacy note |
| `src/shared/` | Message guards, settings, live-audio helpers, fonts, i18n (en/bn/hi), SRT |
| `test/` | Vitest unit tests (run by the root `npm test`) |
| `e2e/` | Playwright tests that load the built extension |

Full guide, permissions and privacy: [docs/EXTENSION.md](../../docs/EXTENSION.md).
