# Project files and Content Credentials

## `.ocproj` project files

An `.ocproj` file is a plain ZIP. Rename it to `.zip` and you can look inside:

| Entry | What it is |
| --- | --- |
| `project.json` | `{ format: "opencaptions.project", version, generator, savedAt, project, files, provenance }` (deflated) |
| `media/<name>` | The source video, stored uncompressed (optional: "Include the video") |
| `music/<name>` | Your own music bed, when the Audio panel uses one |
| `assets/<id>.<ext>` | B-roll images, GIFs and clips |
| `thumb.jpg` | Dashboard thumbnail |

**Versions.** `version` is the format version. The reader migrates older files step by step
(`src/projectfile/migrate.ts`) and refuses files from a newer app with a clear message:

- v0: a bare project object (what the app keeps in IndexedDB), no envelope, no embedded files
- v1: the envelope above
- v2: adds `provenance: { aiVoice }`, used by Content Credentials

**Safety.** Project files come from other people, so the reader (`src/projectfile/zip.ts`,
`schema.ts`) assumes the worst:

- entry names must be relative `a/b` paths of `[A-Za-z0-9._-]` segments: no `..`, absolute or drive
  paths, backslashes or control characters (zip-slip). Nothing is ever written to disk anyway.
- archive ≤ 2 GB, ≤ 256 entries, `project.json` ≤ 32 MB, compression ratio ≤ 200:1, entries may not
  overlap, inflation stops at the declared size, every entry's CRC-32 is checked; ZIP64, encryption
  and multi-disk archives are refused
- the project is validated with zod; feature settings are conformed to their defaults (a wrong type
  falls back to the default); `__proto__` / `constructor` / `prototype` keys are dropped; depth,
  string and array sizes are capped
- opening a file never overwrites a local project: an id that already exists is imported as a copy

**Without the video.** Files saved without the video open to a "choose the original clip"
step; captions, cuts and styles are kept.

## Importing captions from other tools

Editor → transcript → Import accepts:

- **SRT / VTT** (Submagic, CapCut, YouTube, Premiere…): word timings are estimated inside each cue,
  weighted by grapheme count (a letter with its vowel signs counts once) with a short pause after `, ; . ! ? ।`
- **ASS / SSA**: `\k`, `\kf`, `\K`, `\ko` karaoke tags give exact word timings; other override tags,
  `\N` breaks and layered duplicate lines are handled
- **CapCut project files** (`draft_content.json` / `draft_info.json` from the CapCut desktop project
  folder): every clip on a text track; auto-caption clips carry per-word times which are used as-is
- **OpenCaptions JSON** exports

The caption language is guessed from the script (Bengali, Devanagari, else English).

## Content Credentials (C2PA)

Turn on **Add Content Credentials (C2PA)** in the export dialog (MP4 only). After encoding,
OpenCaptions embeds a C2PA manifest with:

- `c2pa.opened`: the source clip, as a `parentOf` ingredient (name and type only)
- `c2pa.edited`: "Captions added with OpenCaptions", and "Silences, filler words or takes removed"
  when the edit cut anything
- `c2pa.edited` with `digitalSourceType: trainedAlgorithmicMedia` when **This video uses an AI voice
  or dub** is ticked (it is ticked automatically for projects that used AI dubbing)
- `org.opencaptions.export`: `{ editedWith: "OpenCaptions", captions, aiVoice }`

No personal data, device data or location is included.

**How it is signed.** Signing happens in the browser with
[`@contentauth/c2pa-web`](https://github.com/contentauth/c2pa-js) (MIT; its WebAssembly, ~9 MB, is
downloaded the first time you use the option and then cached). The claim is signed with ES256 by a
P-256 key generated on your device and stored in IndexedDB as a non-extractable key. Its
certificate is issued by a root that is also made on your device (C2PA validators reject a
self-signed signing certificate, so there are two). The COSE signature and the X.509 certificates
are built in `src/c2pa/`.

**The caveat: "unknown signer".** No certificate authority vouches for that root, so verifiers
such as [contentcredentials.org/verify](https://contentcredentials.org/verify) report the
manifest as intact but the signer as unknown / untrusted (`signingCredential.untrusted`). What you
still get:

- a tamper-evident record: change a byte of the video and validation fails
- a machine-readable statement of how the video was made, including AI voice use, which platforms
  and viewers that read C2PA can show

To be listed as a trusted signer you would need a certificate from a CA on the C2PA trust list,
which a free, account-less browser app cannot hand out. Exports over 1 GB are not signed (an SDK
limit); GIF and transparent WebM exports are never signed.
