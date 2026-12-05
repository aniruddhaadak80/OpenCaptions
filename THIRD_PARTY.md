# Third-party assets and runtimes

OpenCaptions is MIT-licensed. This file lists third-party **assets and runtimes shipped inside the
app** that carry their own licence or attribution requirement. npm dependencies are listed with
their licences in `package-lock.json`; every bundled one is under a permissive licence (MIT,
Apache-2.0, BSD, ISC, OFL or CC BY).

## Animated emoji: Noto Emoji Animation

- What: 39 Lottie animations used by the animated sticker picker and animated keyword emoji.
- Where: `public/stickers/noto/<code>.json` (unmodified), fetched only when a project uses one.
- Source: https://googlefonts.github.io/noto-emoji-animation/
- Copyright: Google LLC
- Licence: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Credit shown in the picker.
  See `public/stickers/noto/LICENSE.md`.

## Lottie player: dotLottie Web (ThorVG)

- What: `@lottiefiles/dotlottie-web` (JavaScript + `dotlottie-player.wasm`, built on the ThorVG
  vector renderer). Renders animated stickers in the preview and the export worker.
- Where: lazy-loaded chunk and self-hosted `.wasm` (no CDN), only when an animated sticker is used.
- Source: https://github.com/LottieFiles/dotlottie-web, https://github.com/thorvg/thorvg
- Licence: MIT (both).

## Imported Lottie files

Lottie files you import stay in your project on your device. They are checked before use: at most
1.5 MB, no links to outside images or fonts (only embedded PNG / JPEG / WebP / GIF), expressions
removed. You are responsible for having the rights to animations you import.
