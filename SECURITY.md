# Security Policy

OpenCaptions runs entirely in the browser and never uploads user media. Security reports help keep that promise true.

## Supported versions

| Version | Supported |
|---|:-:|
| Latest release and `main` | ✅ |
| Older releases | ❌ (please update) |

The hosted instance at https://aniruddhaadak80.github.io/OpenCaptions/ always runs the latest `main`.

## Reporting a vulnerability

**Please do not open a public issue.** Report privately through GitHub:

1. Go to [Security → Report a vulnerability](https://github.com/aniruddhaadak80/OpenCaptions/security/advisories/new).
2. Describe the issue, steps to reproduce, affected browser(s), and impact.

You can expect an acknowledgement within **72 hours** and a status update within **7 days**. Once fixed, the advisory is published with credit to you unless you prefer to stay anonymous.

## What we especially want to hear about

- Anything that runs script in the app, the live overlay or the extension (for example through a crafted file, URL or message).
- A way for a web page, another local program or an AI agent to read or write files through the CLI, the MCP server or the live relay beyond what the docs describe.

- Any path where user media, transcripts, or derived data leave the device.
- Script injection through crafted media metadata, subtitle files (SRT/VTT/ASS), or caption text.
- Service worker or cache poisoning that could serve tampered app code or model weights.
- Supply-chain issues in dependencies that affect the shipped bundle.

## Hardening in place

- **Content-Security-Policy** in the built `index.html` (set by `vite.config.ts`): scripts only from the app's origin plus the hashed inline theme script, `'wasm-unsafe-eval'` for WebAssembly (never `'unsafe-eval'`), network access only to the app and the Hugging Face hub (`huggingface.co`, `*.hf.co`), media and fonts from the app or local `blob:` URLs, `object-src 'none'`. `e2e/csp.spec.ts` fails on any violation.
- Media elements only load object URLs minted from a `Blob`/`File` (`src/lib/object-url.ts`).
- Workers ignore messages from other origins and validate every request's shape (`src/lib/worker-message.ts`).
- Subtitle import strips markup and decodes entities in a single pass (`src/captions/parse.ts`); imported times are clamped to 24 h, files over 32 MB and transcripts over 200,000 words are refused (`src/lib/limits.ts`), and parser errors never quote file content.
- Projects and brand kits restored from IndexedDB / `localStorage` are validated like imported files (`src/state/restore.ts`), because every GitHub Pages site of the same owner shares this origin. No `__proto__` key can reach an object's prototype.
- Download names are reduced to letters, digits and `._ -`, never hidden files or Windows device names (`safeFileName`).
- Chrome extension: MV3 with `activeTab`, `tabCapture`, `offscreen`, `scripting` and `storage` only (no host permissions), a strict extension-page CSP, and sender + shape checks on every `chrome.runtime` message.
- Live relay (`npx opencaptions live`): binds to 127.0.0.1, allows browser origins from an allow-list, requires an access token when it listens beyond loopback (or with `--token`), caps connections and frame sizes, and relays only valid caption messages.
- CLI and MCP server: `ffmpeg` runs without a shell and opens inputs with `-protocol_whitelist file`; MCP outputs must have the tool's file type and never overwrite an input, transcript/script inputs must have their file type, and `OPENCAPTIONS_MCP_ROOT` confines every path to one directory.
- CI: CodeQL (`security-and-quality`) and tests on every pull request, merge group and push to `main`, OpenSSF Scorecard, `npm audit --audit-level=high`, a secret scan (`scripts/secret-scan.mjs`), fast-check fuzzing of every parser (`npm run test:fuzz`), Dependabot, and every workflow action pinned to a full commit SHA with least-privilege `permissions:`.

The latest full audit, with the threat model, each finding, its fix and the remaining risk, is in [docs/SECURITY_AUDIT.md](docs/SECURITY_AUDIT.md).

## Out of scope

- Vulnerabilities in third-party browsers or in the Hugging Face hub itself (please report those upstream).
- Denial of service from processing very large files on your own device.
- Missing security headers on forks or self-hosted copies you do not control.
