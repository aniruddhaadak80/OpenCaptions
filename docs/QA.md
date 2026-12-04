# QA sweep 5 (v0.3.0)

A manual-plus-scripted pass over the Pages build (`npm run build:pages`, served with `vite preview`) and the CLI, run headless in Chromium on Linux (no WebGPU adapter, so transcription runs on WASM). Test media: a 15.8 s English speech clip (flite TTS over a still, 1280×720, AAC 48 kHz) and its SRT.

## What was checked

| Area | Checks | Result |
| --- | --- | --- |
| Landing, import | landing loads, import a real video, import SRT | pass |
| Transcription | Whisper Tiny on WASM, auto language | pass, but the last sentence was dropped ([#20](https://github.com/aniruddhaadak80/OpenCaptions/issues/20)); the dialog claimed WebGPU ([#18](https://github.com/aniruddhaadak80/OpenCaptions/issues/18)) |
| Captions | all 37 styles render, style search + favourite, inline word edit + undo/redo | pass |
| Text edit | select + Delete cuts words, cleanup (fillers, repeats, bad takes, pauses), single-step undo, find & replace + cut matches | pass |
| Cuts | silences + fillers, apply auto-cut | pass; the auto-cut removed the untranscribed last sentence (#20) |
| Navigation | keys 1-7 open panels, Ctrl+K palette, all aspects + fit + zoom | pass |
| Subtitle export | SRT, VTT, ASS, JSON | pass, but zero-length words were dropped after cuts ([#17](https://github.com/aniruddhaadak80/OpenCaptions/issues/17)) |
| Video export | MP4, GIF, WebM overlay at 9:16 with cuts applied (checked with ffprobe and frame grabs) | pass; GIF ran ~5% long ([#19](https://github.com/aniruddhaadak80/OpenCaptions/issues/19)) |
| AI | emphasis + emoji, auto-zoom + SFX, face reframe, clip finder (short-clip message), translate en→hi | pass |
| Audio | enhance voice (denoise + −14 LUFS), music bed + A/B | pass |
| CLI | `opencaptions transcribe -m tiny` on the same clip | pass (51 words, last sentence present) |

## Fixed in this sweep

- #17 zero-length words survive cuts in every export (`remapTranscript`, `isRemoved`).
- #18 the Transcribe dialog asks for a real WebGPU adapter (`src/lib/webgpu.ts`) before showing "WebGPU ✓" and its download size.
- #19 GIF frame delays are spread so the GIF length matches the video within 10 ms.
- #20 auto-cut only removes the edges of a clip (before the first word, after the last) where the audio is actually quiet (`guardEdgeGaps`), so speech Whisper missed stays in the video. Re-transcribing a voiced tail that Whisper skipped is still open as an idea in the issue.

## Re-run after the fixes (rebased on main)

| Area | Checks | Result |
| --- | --- | --- |
| B-roll, censor, brand kit, overlays | suggest + drop image + PiP, auto-censor + bleep, save/export/import kit, sticker + title card | pass |
| Full-chain export | MP4 with AI zoom + SFX + reframe + translation + audio + B-roll + censor + overlays (720×1280, 15.8 s, Opus) | pass |
| Project | autosave + restore after reload from the dashboard | pass |
| i18n | bn and hi editor panels: remaining Latin text is user content and format names only | pass |
| Theme, PWA | system/light/dark cycle; manifest, service worker, offline reload | pass |
| Phone (390 px) | landing and editor without horizontal overflow, every bottom sheet (preview stays visible), palette, export dialog + SRT | pass |
| Console | face-tracking reframe logs one `console.error` from MediaPipe ("INFO: Created TensorFlow Lite XNNPACK delegate") | filed as [#28](https://github.com/aniruddhaadak80/OpenCaptions/issues/28) |

Harness-only failures, not app bugs: the phone "Transcript" tab closes the sheet by design (the transcript is the main view), and the phone editor has no language select in its header (language is in the command palette), so the script's selectors did not apply.

Small tap targets reported on phone sheets are colour and range inputs under 24 px in one dimension; worth a look in a design pass but not filed.
