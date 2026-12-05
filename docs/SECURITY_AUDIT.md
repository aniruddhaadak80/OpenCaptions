# Security audit (December 2026)

An edge-by-edge review of `main` at `49e90af` (after the speaker-diarization merge), re-checked on
`fc2425a` after the templates (#39) and `.ocproj` / Submagic / CapCut import (#40) merges: every place
untrusted data enters the web app, the workers, the Chrome extension, the live-captions relay,
the CLI and the MCP server, plus the build, CI and supply chain. Each finding below lists what was
wrong, what changed, how it is tested, and what risk remains.

Severity uses the usual scale (critical / high / medium / low / info). Nothing found was
critical or high: no path ran attacker script in the app, and no path sent user media off the
device.

## Threat model

**What we protect**

1. The user's media, transcripts and projects: they must never leave the device unless the user
   exports them.
2. The integrity of the app code and model weights the browser runs.
3. The user's machine when they run the CLI, the MCP server or the live relay.
4. The repository and release pipeline (supply chain).

**Who attacks**

| Actor | Reaches us through |
|---|---|
| Someone who hands the user a file | video/audio, `.srt` / `.vtt` / `.json` transcripts, brand-kit `.ockit.json`, scripts, B-roll images |
| A malicious web page | links into the app (URL parameters), cross-origin `postMessage`, the extension's content script running next to it, WebSocket connections to the local relay |
| Another page on the same origin | `localStorage`, IndexedDB and the service worker are shared by every GitHub Pages site of the same owner (`aniruddhaadak80.github.io/*`) |
| A prompt-injected AI agent | MCP tool arguments (file paths, options) |
| Other processes or machines on the network | the live relay's TCP port |
| A compromised dependency or CI action | `npm` packages, GitHub Actions, model hosts |

**Trust boundaries**: page ↔ dedicated workers (`postMessage`), page ↔ overlays
(BroadcastChannel, WebSocket relay), extension popup / offscreen / service worker / content
script (`chrome.runtime` messages), app ↔ storage, app ↔ Hugging Face hub, CLI/MCP ↔ file
system and `ffmpeg`.

## What was already solid (verified, unchanged)

- No `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval` or `new Function`
  anywhere in `src/` or `packages/`; React escapes all text; overlays and captions draw on canvas.
- Subtitle markup is stripped and entities decoded in one pass (`stripTags`), so `&amp;lt;` cannot
  turn into `<`.
- Every dedicated worker checks `event.origin` and validates the request shape
  (`src/lib/worker-message.ts` and per-worker guards); model ids come from fixed catalogues.
- Live-caption messages are validated field by field with size limits (`parseLiveMessage`).
- The extension: MV3, `activeTab` + `tabCapture` + `offscreen` + `scripting` + `storage` only
  (no host permissions), strict extension-page CSP, every `chrome.runtime` message shape-checked
  and sender-checked (`isOwnSender`, `isExtensionPage`), no `externally_connectable`.
- WebAssembly (ffmpeg, ONNX runtime, MediaPipe) and fonts are self-hosted from the app origin;
  model weights load only from `huggingface.co` / `*.hf.co`, enforced by CSP `connect-src`.
- The CLI runs `ffmpeg` with argument arrays (`spawn`, never a shell): no command injection.
- CI: CodeQL `security-and-quality` on every PR and push, Scorecard, `npm audit`, Dependabot,
  every action pinned to a commit SHA, `permissions:` least privilege, `persist-credentials: false`.
- `npm audit`: 0 vulnerabilities at any severity on the audited lockfile.
- Secret scan of the whole git history (1,671 text blobs, 14 token formats): no secrets.

## Findings and fixes

### F1 · Live relay accepted any local or network client (medium)

`npx opencaptions live` checked the `Origin` of browser connections, but clients that send no
`Origin` (any local process, or any machine on the network when `--host 0.0.0.0` was used) could
connect, read the live captions and inject their own. There was also no limit on connections,
and oversized or fragmented control frames were accepted.

**Fix** (`packages/cli/src/live.ts`, `src/live/*`):
- An access token (128-bit, base64url, constant-time compare) is **always required when the
  relay listens beyond loopback**, and on request with `opencaptions live --token`. The printed
  control and OBS URLs carry it as `?token=`; the control page and overlay pass it on to the
  WebSocket, and the copied OBS URL keeps it. Tokens are never stored.
- At most 32 simultaneous connections (`MAX_CLIENTS`), extra ones get `503`.
- Control frames over 125 bytes or fragmented close the connection with `1002` (RFC 6455 §5.5).

**Tests**: `packages/cli/test/live.test.ts` (token required / wrong / right, loopback detection,
connection cap, 200-byte ping); fuzz of overlay params and token round-trip.

**Residual**: on loopback without `--token`, any process running as the user can still talk to
the relay. That process already has the user's privileges, so this is accepted.

### F2 · MCP server wrote and read any path an agent named (medium)

MCP tool arguments come from an AI agent, which a prompt injection can steer. `output` could be
any path (`~/.bashrc`, `~/.ssh/authorized_keys` would be overwritten with subtitle text), an
output could overwrite its own input, and `transcript` / `script` could point at any file, whose
content could come back in parser error messages (`JSON.parse` quotes the text it fails on, and
`parseTimestamp` echoed the bad line).

**Fix** (`packages/cli/src/paths.ts`, `packages/cli/src/mcp.ts`, `src/captions/parse.ts`,
`src/engine/exporters.ts`):
- Outputs must have the extension the tool produces (media: `.mp4 .mov .m4v .mkv .webm .m4a .mp3
  .wav .aac .ogg .opus .flac`; subtitles: `.srt .vtt .ass .json`; transcripts: `.json`) and may
  never resolve (symlinks included) to one of the call's inputs.
- Transcript inputs must be `.json/.srt/.vtt`; script inputs `.txt/.md/.text`.
- `OPENCAPTIONS_MCP_ROOT=/some/dir` (or `createServer({ root })`) confines every path to that
  directory, checked on the real path so `..` and symlinks cannot escape.
- Parser errors no longer quote file content.

**Tests**: `packages/cli/test/mcp.test.ts` (`.bashrc` refused and not created, overwrite refused,
`/etc/hostname` as transcript refused, root confinement), fuzz "errors never echo file content".

**Residual**: without `OPENCAPTIONS_MCP_ROOT`, media inputs may still be any readable file and
outputs any directory the user can write. Set the variable when you connect an agent you do not
fully trust. The typed CLI keeps full freedom (the user is the one typing).

### F3 · Crafted media could make ffmpeg open network URLs (medium)

The CLI and MCP server pass user files to `ffmpeg` / `ffprobe`. A crafted file (an HLS playlist
renamed `.mp4`, a concat list) can make ffmpeg open other protocols, a known SSRF / local-file
disclosure class. A path like `http:…` or one starting with `-` could also be read as a URL or an
option.

**Fix** (`packages/cli/src/media.ts`, `render.ts`, `cuts.ts`): every input is opened with
`-protocol_whitelist file` (inherited by nested demuxers) and every path is passed as
`file:<absolute path>`. Verified with an HLS playlist pointing at `http://127.0.0.1:9/`: ffmpeg
now refuses with "Protocol 'http' not on whitelist 'file'".

**Residual**: ffmpeg's own demuxers still parse untrusted bytes; keep ffmpeg updated.

### F4 · Restored projects and brand kits were trusted blindly (medium)

`localStorage` and IndexedDB are shared by every GitHub Pages site under
`aniruddhaadak80.github.io`, so a bug in any other site of the same owner could plant data here.
Projects were loaded from IndexedDB as-is, the saved brand kit was spread straight from
`JSON.parse`, stored "media" was not checked to be a `Blob`, and B-roll asset ids were used as
object keys (`__proto__` would have replaced the result object's prototype).

**Fix** (`src/state/restore.ts`, `src/state/persist.ts`, `src/state/brand.ts`): a stored project
first goes through the same zod schema as an imported `.ocproj` (`validateProject`, loaded lazily);
if an older project fails it, the lenient `sanitizeStoredProject` still opens it safely. That
fallback checks the id pattern, rebuilds every word with clamped times, rebuilds
`meta` with `defineProperty` (a `__proto__` key stays a plain own key), validates cut settings,
reframe, style id and brand (`sanitizeBrand`), and drops malformed optional blocks.
`sanitizeSummaries` does the same for the project list; only real `Blob`s are used as media,
thumbnails, music and assets; asset maps use `defineProperty`; the saved brand kit goes through
`sanitizeBrand`.

**Tests**: fuzz (`src/fuzz/security.fuzz.test.ts`) with `fc.anything`, JSON values and
`__proto__` / `constructor` payloads, asserting no `Object.prototype` pollution; e2e
`malicious.spec.ts` plants hostile `localStorage` and IndexedDB records and reloads.

**Residual**: in the lenient fallback, feature blocks the schema does not know are kept as plain
values under safe keys and rely on each feature's own defaults. A small set of boolean opt-ins in `localStorage` (for example, consent to download a
non-commercial dubbing model) could be set by another same-origin page; the consequence is a
model download, never code execution. Moving the app to its own origin (custom domain) removes
this whole class: [#47](https://github.com/aniruddhaadak80/OpenCaptions/issues/47).

### F5 · Imported files had no size or numeric limits (low)

A subtitle with `99999…9:00:00` hours parsed to `Infinity`; a `.json` with `start: 1e308` was
"finite" and accepted; files and word arrays had no caps. Results ranged from a stuck timeline to
`NaN` durations.

**Fix** (`src/lib/limits.ts`, `src/captions/parse.ts`, `src/engine/exporters.ts`,
`src/app/actions.ts`, `src/components/panels/BrandPanel.tsx`): hours limited to 6 digits; every
imported time clamped to 24 h; at most 200,000 words / cues and 50,000 pages; text files over
32 MB are refused before they are read.

**Tests**: fuzz "timestamps never become Infinity and imports are clamped to 24 h"; e2e imports
`e2e/fixtures/malicious/xss.srt` and `pollute.json`.

### F6 · Download names could be hidden files or device names (low)

`safeFileName` kept leading dots (`.bashrc`), allowed `..`, had no length cap, did not avoid
Windows device names, and dropped Bengali / Devanagari vowel signs.

**Fix** (`src/lib/media.ts`): letters, combining marks, digits and `._ -` only; no leading dots or
dashes; at most 100 characters; `CON`, `NUL`, `COM1`… become `opencaptions`.

### F7 · ASS export title could break out of its line (low)

A newline in a project name became a new line in `[Script Info]`, which could add sections.
**Fix**: the title is forced onto one line (`src/engine/exporters.ts`).

### F8 · Hosting headers (info)

GitHub Pages cannot send headers, so the CSP stays a `<meta>` tag (strict: `script-src 'self'
'wasm-unsafe-eval'` plus hashes, never `'unsafe-eval'`, `object-src 'none'`). For hosts that can
(`vercel.json`), responses now also send `Content-Security-Policy: frame-ancestors 'none';
object-src 'none'; base-uri 'self'`, `Cross-Origin-Resource-Policy: same-origin` and HSTS.

**Residual**:
- `style-src 'unsafe-inline'` remains: React style attributes need it. With no HTML injection
  path it cannot be used for script.
- Trusted Types are not enforced: MediaPipe and the ONNX/ffmpeg loaders create script and worker
  URLs without a policy, so `require-trusted-types-for 'script'` breaks face tracking and export.
  Revisit when those libraries support Trusted Types: [#48](https://github.com/aniruddhaadak80/OpenCaptions/issues/48).
- SRI: all third-party code is bundled or self-hosted, so there is nothing cross-origin to hash.
  Model weights from Hugging Face are pinned by repository and file, and voice / transliteration
  files by catalogue id and revision.

### F9 · New import formats from #39 / #40 (low)

The `.ocproj` reader is well hardened (path, size, ratio, overlap and CRC checks before inflating;
zod schema). Three gaps were closed:
- `.ass` / `.ssa` and CapCut draft times were not clamped (a CapCut `start` of `1e308` µs stayed
  "finite"); they now go through the same 24 h clamp and 200,000-cue cap as SRT/VTT.
- `.ocproj` asset ids allow `_`, so an id of `__proto__` would have replaced the prototype of the
  asset map; it is now set with `defineProperty`.
- Blob types inside an `.ocproj` came from the archive; only `image/*`, `video/*` and `audio/*`
  are kept now, so an archive cannot mint a `text/html` `blob:` URL on the app origin.

Template files (`.octemplate.json`) were already size-capped and sanitised; no change.

### F10 · CI and Scorecard (info)

- Scorecard **SAST (#18)** and **CI-Tests (#30)** were below 10 because a few commits reached
  `main` by direct push, which never had a pull-request check run. CodeQL and CI already ran on
  every PR and push; they now also run on `merge_group`, and the fuzz workflow too. The remaining
  gap closes as those older commits age out of Scorecard's window, provided every change lands
  through a pull request (including integration merges).
- New CI step: `node scripts/secret-scan.mjs` (single read per file, no stat-then-read race) scans tracked files on every PR for 14 credential
  formats (`--history` scans every blob in the repository).
- Scorecard #16 (branch protection), #20 (code review), #21 (maintained) and #22 (CII badge) need
  repository settings or time and were left to the owner.

## Tests added

| Where | What |
|---|---|
| `src/fuzz/security.fuzz.test.ts` | fast-check properties for `parseLiveMessage`, overlay URL params + token round-trip, `sanitizeStoredProject`, `sanitizeSummaries`, saved brand kit, timestamp / JSON overflow, error messages, `safeFileName`, extension message parsers and `sanitizeSettings`; every test asserts `Object.prototype` stays clean. Runs 200 cases in CI and 5,000 in the fuzz job. |
| `packages/cli/test/live.test.ts` | relay token, loopback detection, URLs, connection cap, oversized control frame |
| `packages/cli/test/mcp.test.ts` | output type, overwrite, transcript type, `OPENCAPTIONS_MCP_ROOT` confinement |
| `e2e/malicious.spec.ts` + `e2e/fixtures/malicious/` | hostile SRT (script tags, event handlers, entity-encoded script, 999,999-hour timestamps), polluting JSON, hostile overlay URL, hostile `localStorage` and IndexedDB records: no script runs, no dialog, no pollution, no page error |

Existing fuzz suites (`parse.fuzz`, `exporters.fuzz`, `brand-kits.fuzz`) and `e2e/csp.spec.ts`
remain.

## Re-running the audit

```bash
npm audit --audit-level=high
node scripts/secret-scan.mjs --history
npm run test:fuzz
npx playwright test e2e/malicious.spec.ts e2e/csp.spec.ts --workers=1
grep -rnE 'innerHTML|dangerouslySetInnerHTML|insertAdjacentHTML|new Function|eval\(' src packages
```
