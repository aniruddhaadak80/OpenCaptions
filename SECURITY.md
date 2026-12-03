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

- Any path where user media, transcripts, or derived data leave the device.
- Script injection through crafted media metadata, subtitle files (SRT/VTT/ASS), or caption text.
- Service worker or cache poisoning that could serve tampered app code or model weights.
- Supply-chain issues in dependencies that affect the shipped bundle.

## Out of scope

- Vulnerabilities in third-party browsers or in the Hugging Face hub itself (please report those upstream).
- Denial of service from processing very large files on your own device.
- Missing security headers on forks or self-hosted copies you do not control.
