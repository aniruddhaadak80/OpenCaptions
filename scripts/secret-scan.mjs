#!/usr/bin/env node
/**
 * Fails when a credential-shaped string is committed. A small, dependency-free stand-in for
 * gitleaks covering the token formats that matter for this project (cloud, GitHub, npm, Hugging
 * Face, AI APIs, chat webhooks, private keys).
 *
 *   node scripts/secret-scan.mjs            # tracked files in the working tree (CI)
 *   node scripts/secret-scan.mjs --history  # every blob reachable from any ref
 *
 * Matches print as `path: rule <first 8 chars>…` so the log never repeats a secret.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export const RULES = [
  ['AWS access key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{36,}\b/],
  ['GitHub fine-grained token', /\bgithub_pat_[A-Za-z0-9_]{60,}\b/],
  ['npm token', /\bnpm_[A-Za-z0-9]{36}\b/],
  ['Hugging Face token', /\bhf_[A-Za-z0-9]{34,}\b/],
  ['OpenAI key', /\bsk-(?:proj-)?[A-Za-z0-9_-]{40,}\b/],
  ['Anthropic key', /\bsk-ant-[A-Za-z0-9_-]{40,}\b/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['Slack token', /\bxox[abposr]-[A-Za-z0-9-]{10,}\b/],
  ['Slack webhook', /https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/]{20,}/],
  ['Discord webhook', /https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]{20,}/],
  ['Stripe live key', /\b[rs]k_live_[A-Za-z0-9]{20,}\b/],
  ['GitLab token', /\bglpat-[A-Za-z0-9_-]{20,}\b/],
  ['Private key', /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/],
]

const BINARY = /\.(png|jpe?g|gif|webp|ico|mp4|webm|mov|wav|mp3|m4a|ogg|woff2?|ttf|otf|onnx|bin|wasm|zip|gz|pdf)$/i
const MAX_BYTES = 5 * 1024 * 1024

/** Rule names and redacted previews of every match in `text`. */
export function scanText(text) {
  const hits = []
  for (const [rule, re] of RULES) {
    for (const m of text.matchAll(new RegExp(re.source, 'g'))) hits.push({ rule, preview: `${m[0].slice(0, 8)}…` })
  }
  return hits
}

const git = (args, input) => execFileSync('git', args, { input, maxBuffer: 1 << 30 })

function* trackedFiles() {
  for (const path of git(['ls-files', '-z']).toString().split('\0')) {
    if (!path || BINARY.test(path)) continue
    try {
      // One read, then the size check (no stat-then-read race).
      const buf = readFileSync(path)
      if (buf.length > MAX_BYTES) continue
      yield [path, buf.toString('utf8')]
    } catch {
      // deleted in the working tree
    }
  }
}

function* historyBlobs() {
  const names = new Map()
  for (const line of git(['rev-list', '--objects', '--all']).toString().split('\n')) {
    const sp = line.indexOf(' ')
    if (sp > 0 && !names.has(line.slice(0, sp))) names.set(line.slice(0, sp), line.slice(sp + 1))
  }
  const ids = [...names].filter(([, p]) => !BINARY.test(p)).map(([id]) => id)
  const checked = git(['cat-file', '--batch-check'], `${ids.join('\n')}\n`).toString().split('\n')
  const blobs = checked
    .map((l) => l.split(' '))
    .filter((p) => p[1] === 'blob' && Number(p[2]) <= MAX_BYTES)
    .map((p) => p[0])
  const out = git(['cat-file', '--batch'], `${blobs.join('\n')}\n`)
  let i = 0
  while (i < out.length) {
    const nl = out.indexOf(10, i)
    const [id, , size] = out.subarray(i, nl).toString().split(' ')
    const n = Number(size)
    yield [`${names.get(id)} (${id.slice(0, 7)})`, out.subarray(nl + 1, nl + 1 + n).toString('utf8')]
    i = nl + 2 + n
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const history = process.argv.includes('--history')
  let files = 0
  const found = []
  for (const [path, text] of history ? historyBlobs() : trackedFiles()) {
    files++
    for (const h of scanText(text)) found.push(`${path}: ${h.rule} ${h.preview}`)
  }
  if (found.length) {
    console.error(`secret-scan: ${found.length} possible secret(s):\n${found.join('\n')}`)
    process.exit(1)
  }
  console.log(`secret-scan: ${files} ${history ? 'blobs in history' : 'tracked files'} clean`)
}
