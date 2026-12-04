# Caption any video: the OpenCaptions Chrome extension

`packages/extension` is a Manifest V3 extension that puts **live captions on any video playing in a Chrome tab**: YouTube, Instagram, X, a college lecture portal, a Zoom recording, a news site. Speech is turned into text **on your device** by the same Whisper engine the OpenCaptions editor uses, and drawn over the video with the editor's own caption styles. An optional second line translates the captions with Chrome's built-in on-device translator, and everything captured can be downloaded as an SRT file.

It never downloads the site's video or audio and never uploads anything.

> Status: built and tested in this repo, **not on the Chrome Web Store yet**. Install it unpacked (below).

<p align="center">
  <img src="assets/screenshots/extension-overlay.png" width="520" alt="A Hormozi-style caption, FIVE NODES AND, drawn over a lecture video by the extension"/>
  <img src="assets/screenshots/extension-popup.png" width="220" alt="The extension popup: Start captions, language, accuracy, style, size, position, translation line, Download SRT and the privacy note"/>
  <img src="assets/screenshots/extension-popup-bn.png" width="220" alt="The same popup in Bengali"/>
</p>

## Install (unpacked)

1. Build it: `npm ci && npm run build:extension`. This writes `packages/extension/dist/unpacked/` and `packages/extension/dist/opencaptions-extension-<version>.zip`.
2. Open `chrome://extensions`, switch on **Developer mode**, click **Load unpacked** and pick `packages/extension/dist/unpacked`.
   (Or unzip the zip somewhere and load that folder.)
3. Pin **OpenCaptions** from the puzzle-piece menu.

Requires desktop Chrome or Chromium 116+ (offscreen documents and `tabCapture.getMediaStreamId`). The translation line needs Chrome 138+ on desktop with the Translator API.

## Use

1. Open a tab with a video and click the OpenCaptions toolbar button.
2. Pick the **spoken language** (or leave **Auto-detect**), the **accuracy** (Fast = Whisper tiny, about 41 MB; Better = Whisper base, about 77 MB, both downloaded once and cached), a **caption style**, size and position, and optionally a **translation line** language.
3. Press **Start captions**. The first time, the model downloads (progress shows in the popup and in a small pill on the page). Then captions appear over the largest playing video on the page, or across the bottom of the window when there is no video (podcasts, audio lectures).
4. Style, size and position changes apply live. Press **Stop captions** to end; the model is unloaded.
5. **Download SRT** saves everything captured in this session (grouped as normal subtitles, two lines of up to 42 characters). **Download translated SRT** appears when a translation line was on.

Captions follow the video into fullscreen (when the site fullscreens a container, as YouTube does). The overlay is click-through, so the player's own controls keep working.

## How it works

```text
popup ──start(tabId, settings)──▶ background (service worker)
                                    │ tabCapture.getMediaStreamId(tab)
                                    │ scripting.executeScript(content.js)   ← activeTab grant, no host permissions
                                    │ offscreen.createDocument(USER_MEDIA)
                                    ▼
                         offscreen document
                           getUserMedia(tab stream) ──▶ speakers (the tab stays audible)
                           AudioWorklet tap ─▶ 16 kHz resampler ─▶ pause-aligned 2.5–7 s windows
                           ─▶ src/engine/worker.ts (the app's Whisper worker, WebGPU or WASM)
                                    │ words (capture-relative times)
                                    ▼
                         background ──▶ content script overlay (closed shadow root, <canvas>)
                                         src/render/captions.ts drawCaptions + the app's presets
                                         optional Translator API line, aria-live text for screen readers
```

- **Engine reuse.** The offscreen document spawns `src/engine/worker.ts` unchanged: same model ids (`onnx-community/whisper-*_timestamped`), dtypes, WebGPU-with-WASM-fallback and request validation as the web app. ONNX Runtime's WASM files are bundled into the package, not fetched from a CDN.
- **Live windows.** Audio is cut at pauses (or at 7 s), so words are rarely split. When Whisper falls behind, queued windows are merged into one call (up to 28 s) so captions catch up instead of drifting further behind. Silent windows are skipped.
- **Timing.** Words carry capture-relative times. The overlay replays them on the capture clock minus a small, adaptive delay, so word-by-word animations (karaoke, pop, highlight) play as in the editor, a few seconds behind the audio. The delay rises at once when a batch arrives late and eases back down slowly.
- **Styles and fonts.** The overlay draws with the editor's renderer and all 37 presets. The style fonts (latin subsets from Fontsource, OFL) and Noto Sans Bengali / Devanagari are bundled; the background hands the bytes to the content script, which registers them with the `FontFace` API, so sites that block web fonts in their CSP still show the right font.
- **Translation.** The content script uses `Translator.create({ sourceLanguage, targetLanguage })` and translates each finished caption page once. Model downloads need a click, so the popup starts the download when you press Start with a fixed spoken language. With Auto-detect the line appears only if the pair is already downloaded. Not available: the line is skipped and captions continue.

## Permissions

| Permission | Why |
|---|---|
| `activeTab` | Inject the overlay into the tab you clicked the button on, only then. No access to any other site. |
| `tabCapture` | Read that tab's audio stream for transcription. |
| `offscreen` | A hidden extension page to run the audio pipeline and Whisper (service workers have no audio or WebGPU). |
| `scripting` | Inject the overlay script with the `activeTab` grant. |
| `storage` | Remember your settings; keep the current session's captions in memory-only session storage for the SRT download. |

No host permissions, no content scripts declared in the manifest, no `web_accessible_resources`, no `externally_connectable`, no `downloads` permission (the popup saves the SRT itself). After a navigation to another site the grant ends and capture stops.

## Security and privacy

- **No remote code.** Every script, worklet and WASM file ships in the package. The extension CSP is `script-src 'self' 'wasm-unsafe-eval'` (WASM compilation for ONNX Runtime, never JS `eval`), `object-src 'none'`, `worker-src 'self'`, and `connect-src` limited to the Hugging Face hub, where the Whisper weights (data, not code) come from.
- **No uploads, no media downloads.** Audio stays in the offscreen document and the Whisper worker. The extension never fetches the site's media files; it only measures where the page's `<video>` element sits.
- **Validated messages.** Every message between the popup, background, offscreen document, content script and the Whisper worker is shape-checked on arrival (`src/shared/messages.ts`), and senders are checked: control messages only from the extension's own pages, translation reports only from the content script in the captured tab.
- **No HTML from data.** Captions are drawn on a canvas and announced with `textContent`; the overlay lives in a closed shadow root with `pointer-events: none`.
- **Storage.** Settings in `chrome.storage.local`. Captured words in `chrome.storage.session` (cleared when the browser closes, not readable by content scripts). Nothing else is stored.
- **Accessibility.** The popup is keyboard and screen-reader friendly (labels, visible focus, contrast at least 4.5:1, axe-checked in e2e). The overlay mirrors the current caption into a polite `aria-live` region.

## Languages

The popup and overlay are in English, Bengali and Hindi (`src/shared/i18n.ts`, emitted as Chrome `_locales`), following Chrome's UI language. Whisper transcribes 99 languages; Bengali, Hindi and English are listed first.

## Develop and test

| Command | What it does |
|---|---|
| `npm run build:extension` | Build `packages/extension/dist/unpacked` and the zip |
| `npm test` | Unit tests, including `packages/extension/test` (resampler, chunker, lag clock, live session with a fake engine, message guards, overlay, SRT, i18n, manifest, fonts, zip) |
| `npm run test:extension:e2e` | Playwright with the unpacked extension loaded (needs a full Chromium: `npx playwright install chromium`, or `PW_CHROMIUM_PATH=/path/to/chromium`) |

The e2e suite loads the real extension: service worker and manifest, the popup (controls, persistence, privacy note, axe), the app's Whisper worker starting under the extension CSP, and the built content script drawing captions over a page video on a site whose CSP forbids web fonts, staying click-through, and producing a translation line through a stubbed Translator. Starting a real tab capture needs a click on the toolbar button, which automation cannot do, so the capture-to-Whisper path is covered by unit tests with a fake engine and by manual testing.

Icons are rendered from `public/favicon.svg` by `node packages/extension/scripts/icons.mjs`.

## Not yet

- Web Store listing (the zip is ready to upload; publishing is a separate, manual step).
- "Send this moment to OpenCaptions": hand the captured captions of the last minute to the editor (the extension will still never download platform media).
- Captions inside cross-origin iframes (embedded players): the overlay then sits over the whole window.
- Sharing the rolling-window code with the planned in-app `/live` route.
