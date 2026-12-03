# Contributing to OpenCaptions

Thanks for helping make free, private captions better for every creator. This guide gets you from clone to merged PR.

## Ground rules

- **Privacy first.** OpenCaptions never uploads user media. PRs that add a server round-trip, analytics, or third-party tracking will not be merged. Network requests are limited to the app itself and public model weights.
- **Keep it free.** No paywalls, sign-ins, or watermarks.
- Be kind. Everyone here follows the [Code of Conduct](CODE_OF_CONDUCT.md).

## Getting set up

Requirements: **Node.js 22+**, npm, and a Chromium browser for WebGPU testing.

```bash
git clone https://github.com/<you>/OpenCaptions.git
cd OpenCaptions
npm ci
npm run dev
```

Before you push:

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

End-to-end tests (optional locally, they need browsers installed):

```bash
npx playwright install --with-deps chromium
npm run test:e2e
```

## Where things live

| Path | What |
|---|---|
| `src/engine/` | Transcription (Whisper via Transformers.js), word timing, silence and filler detection. Pure TypeScript, no React. |
| `src/` (everything else) | The React app: editor, caption styles, reframing, export UI. |
| `public/` | Icons and PWA assets. |
| `docs/` | Docs, launch copy and README artwork. |
| `.github/` | CI, deploy, CodeQL, release automation, templates. |

## Good first contributions

- **A new caption style.** Styles are the most visible part of the app and a great first PR. Include a short screen recording or GIF in the PR.
- **Filler words for your language.** Add the common fillers ("um", "eh", "matlab", "mane") for a language you speak, with tests.
- **Docs and translations.** Fix anything unclear in the README or docs.
- Issues labelled [`good first issue`](https://github.com/aniruddhaadak80/OpenCaptions/labels/good%20first%20issue) and [`help wanted`](https://github.com/aniruddhaadak80/OpenCaptions/labels/help%20wanted).

## Branches, commits and PRs

1. Fork and create a branch from `main`: `feat/neon-style`, `fix/srt-timestamps`.
2. Use [Conventional Commits](https://www.conventionalcommits.org/) so release notes write themselves:
   - `feat: add neon glow caption style`
   - `fix(engine): keep word timings after inline edit`
   - `docs: clarify self-hosting headers`
   - `chore(deps): bump vite`
3. Keep PRs focused. One feature or fix per PR.
4. Fill in the PR template, including screenshots for UI changes and the browsers you tested.
5. CI (lint, typecheck, tests, build) must pass.

## Testing caption timing

Timing bugs are the ones creators notice. When you touch the engine or export:

- Add a unit test next to the code (`*.test.ts`).
- Check an exported SRT in a real player (VLC or mpv) and confirm the burned-in MP4 stays in sync to the end of the clip.

## Reporting bugs and requesting features

Use the [issue templates](https://github.com/aniruddhaadak80/OpenCaptions/issues/new/choose). For bugs, include your browser and version, whether WebGPU was available, the model size, and the clip length. Never attach private footage; a short public sample is enough.

Security issues: please follow [SECURITY.md](SECURITY.md) instead of opening a public issue.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
