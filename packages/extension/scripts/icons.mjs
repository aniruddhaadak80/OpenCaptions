// Rasterise the app logo (public/favicon.svg) into the extension's toolbar/store icons.
// Run once after changing the logo: node packages/extension/scripts/icons.mjs
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'

const svg = readFileSync(new URL('../../../public/favicon.svg', import.meta.url))
const img = await loadImage(svg)
const out = new URL('../public/icons/', import.meta.url)
mkdirSync(out, { recursive: true })
for (const size of [16, 32, 48, 128]) {
  const c = createCanvas(size, size)
  c.getContext('2d').drawImage(img, 0, 0, size, size)
  writeFileSync(new URL(`icon-${size}.png`, out), c.toBuffer('image/png'))
}
console.log('extension icons written')
