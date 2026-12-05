# Live captions

[`/live/`](https://aniruddhaadak80.github.io/OpenCaptions/live/) turns speech into animated captions while you talk, on your own device.

```
mic / tab audio ─► AudioWorklet ─► 16 kHz resampler ─► rolling window ─► Whisper worker (WebGPU / WASM)
                                                             │
                     committed + tentative words ◄───────────┘
                               │
              display timing (one slot per new word) ─► canvas (same renderer as the editor and export)
                               │
          BroadcastChannel ─► pop-out / overlay tabs        WebSocket ─► npx opencaptions live ─► OBS overlay
```

## How it works

- **Capture** (`src/live/capture.ts`): `getUserMedia` for the microphone, `getDisplayMedia` for a tab or screen
  (Chrome / Edge share tab audio with the video track, which is stopped at once), or a synthetic demo signal.
  `public/live-capture-worklet.js` downmixes to mono and posts 2048-sample blocks.
- **Rolling window** (`src/live/rolling.ts`): the audio since the last committed word is re-transcribed every ≥0.6 s.
  A word is committed when two consecutive hypotheses agree on it (LocalAgreement, as in whisper_streaming), when
  the speaker pauses after it (1.1 s), or when the window passes 12 s. Committed words never change; the rest is shown
  as tentative text. Silent windows skip the model.
- **Display timing** (`src/live/display.ts`): each new word gets its own slot from the moment it arrives, so the
  styles' word-by-word animations play during a stream; a backlog is caught up quickly.
- **Latency** (`src/live/latency.ts`): time from the window being cut to its words being on screen, smoothed.
  Under 1.2 s is "fast", under 2.5 s "OK".
- **Translation line** (`src/live/translate.ts`): finished sentences are translated by the AI worker (Opus-MT, NLLB
  for other pairs); the newest one is drawn under the captions.

## OBS

1. Run `npx opencaptions live` (or `npm run cli -- live` from a clone). It listens on `ws://127.0.0.1:7878`.
2. Open the control page it prints (`…/live/?ws=7878`), or turn on **Send to OBS through the local relay** on `/live/`.
3. In OBS add a **Browser** source with the overlay URL from the page (`…/live/overlay/?ws=7878`), sized like your
   canvas (e.g. 1920×1080). The page background is transparent.
4. Press **Start**. Style, position and size changes on the control page reach the overlay.

OBS runs its own browser, so a BroadcastChannel from Chrome never reaches it; the relay bridges the two. The pop-out
window (same browser) needs no relay.

### Overlay URL parameters

| Parameter | Values | Default |
| --- | --- | --- |
| `style` | any style id (`opencaptions styles`) | follows the control page |
| `show` | `both`, `original`, `translation` | `both` |
| `lang` | show the translation line only in this language (`hi`, `en`, …) | any |
| `bg` | `transparent`, `green`, `black` | `transparent` |
| `pos` | vertical position 0–1 | follows the control page |
| `scale` | 0.3–3 | follows the control page |
| `room` | `[a-z0-9-]{1,32}`, to run several sessions side by side | `main` |
| `ws` | relay port 1024–65535 | none (BroadcastChannel only) |

The control page also takes `?engine=demo` (no-download demo recogniser) and `?ws=<port>`.

## Security

- Audio never leaves the tab. Only caption text goes to overlays.
- Every message (BroadcastChannel or WebSocket) is checked by `parseLiveMessage` in `src/live/protocol.ts`: exact
  shape, bounded sizes (80 words, 64 characters a word, 400 for the translation), known style-id and language
  patterns. Overlays draw text on a canvas, never as HTML.
- The relay binds to 127.0.0.1, accepts browser connections only from the public site, localhost and origins you pass
  with `--allow-origin`, relays only valid live messages up to 64 KiB, and keeps nothing.
- `opencaptions live --token` requires a random access token; the printed control and OBS URLs carry it as `&token=…`,
  so paste those URLs as they are. A token is always required when `--host` is not a loopback address. The relay
  accepts at most 32 connections.
- The page's CSP allows `ws://127.0.0.1:*` and `ws://localhost:*` in `connect-src` for the relay, nothing else new.
