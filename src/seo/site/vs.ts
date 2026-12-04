/**
 * Head-to-head pages (/vs/<tool>/). Every competitor figure was read on the vendor's own public
 * page on CHECKED (USD, default market) and is shown "as of Dec 2026"; vendors change prices and
 * localise them, so update `checked`, the figures and the sources together. Plain text only: it is
 * rendered as React text, never as HTML.
 */
export const CHECKED = '2026-12-04'
export const AS_OF = 'as of Dec 2026'

/** Who comes out ahead on a row: drives the check / cross mark next to each cell. */
export type Edge = 'us' | 'them' | 'tie'

export interface VsRow {
  label: string
  them: string
  us: string
  edge: Edge
}

export interface VsPage {
  /** Route id in ./routes.ts. */
  id: string
  them: string
  kicker: string
  h1: string
  lede: string
  /** Short answer first: who should pick which. */
  verdict: string
  rows: VsRow[]
  /** Where the other tool is genuinely better. */
  theyWin: string[]
  weWin: string[]
  /** Moving an existing project over. */
  switching: string[]
  faq: { q: string; a: string }[]
  sources: { label: string; url: string }[]
  /** The longer guide page for this tool, when there is one (route id). */
  guide?: string
}

const PRIVATE_ROW: VsRow = { label: 'Where your video goes', them: '', us: 'Nowhere: it is processed inside your browser tab', edge: 'us' }
const ACCOUNT_ROW: VsRow = { label: 'Account required', them: 'Yes', us: 'No', edge: 'us' }
const OPEN_ROW: VsRow = { label: 'Open source', them: 'No', us: 'Yes, MIT licence', edge: 'us' }
const SUBS_ROW: VsRow = { label: 'Subtitle files', them: '', us: 'SRT, VTT, ASS and JSON, free', edge: 'us' }

export const VS_PAGES: VsPage[] = [
  {
    id: 'vs-submagic',
    them: 'Submagic',
    kicker: 'Head to head',
    h1: 'OpenCaptions vs Submagic',
    lede: 'Both give you bouncy word-by-word captions, cut the dead air and export vertical video. Submagic does it in the cloud on a monthly plan; OpenCaptions does it on your own device for $0, with nothing uploaded.',
    verdict:
      'Pick OpenCaptions if you want unlimited captioned videos with no length cap, no account and no upload. Pick Submagic if you need its stock B-roll library, eye-contact correction, AI dubbing, social publishing or 4K exports, and you are happy to pay for them.',
    rows: [
      { label: 'Price', them: `Starter $12/mo billed yearly ($144/yr) or $19 month to month; Pro $23/mo yearly or $39 monthly (${AS_OF})`, us: '$0, no plans, no credits', edge: 'us' },
      { label: 'Free option', them: `Free trial; exporting the video needs a paid plan (${AS_OF})`, us: 'Everything, permanently, no watermark', edge: 'us' },
      { label: 'Captioned videos per month', them: '15 on Starter, 40 on Pro', us: 'No limit', edge: 'us' },
      { label: 'Length per video', them: '2 min on Starter, 5 min on Pro, 30 min on Business', us: 'No fixed cap; limited by your device’s memory', edge: 'us' },
      { label: 'Animated caption styles', them: '35+ templates', us: '37 styles, custom fonts and brand kits', edge: 'tie' },
      { label: 'Speech languages', them: '118 listed', us: '99 (Whisper), plus on-device translation', edge: 'them' },
      { label: 'Remove silences and bad takes', them: 'Pro plan and up', us: 'Included, plus filler words and edit-by-text', edge: 'us' },
      { label: 'Highest export', them: '1080p 30 fps on Starter, 2K on Pro, 4K 60 fps on Business', us: '1080p at 24, 30 or 60 fps', edge: 'them' },
      { ...SUBS_ROW, them: 'SRT' },
      { label: 'Stock B-roll, eye contact, AI dubbing', them: 'Yes, on paid plans', us: 'Your own B-roll only; no eye contact or dubbing on the main site yet', edge: 'them' },
      { ...PRIVATE_ROW, them: 'Uploaded to Submagic’s cloud' },
      ACCOUNT_ROW,
      OPEN_ROW,
    ],
    theyWin: [
      'A huge stock library (Storyblocks B-roll and music) and AI features we do not have: eye-contact correction, dubbing into many languages, its Iris editor.',
      'Speed that does not depend on your computer: its servers do the work, so an old laptop is not a problem.',
      '4K 60 fps exports on the Business plan, team workspaces, social publishing and an API.',
    ],
    weWin: [
      'No meter: caption as many videos as you like, as long as you like, without a monthly quota.',
      'Privacy by design: the footage never leaves your device, which matters for client work, NDAs and classrooms.',
      'Subtitle files in four formats, a transparent caption overlay for other editors, a command line and an MCP server for AI agents.',
      'A Bengali and Hindi interface, and it keeps working offline once installed.',
    ],
    switching: [
      'Export your captions from Submagic as an SRT file.',
      'Open the same video in OpenCaptions and import the SRT (Transcript panel, Import).',
      'Pick a style, cut the silences, and export an MP4 with no watermark.',
    ],
    faq: [
      { q: 'Is OpenCaptions as accurate as Submagic?', a: 'Both use Whisper-class speech recognition. Choose the base or small model for accents and noisy audio, and fix any word inline before you export.' },
      { q: 'Why is OpenCaptions free when Submagic is not?', a: 'Your device does the work, so there is no server bill to pass on. The code is MIT licensed and there is no paid tier at all.' },
      { q: 'Can I keep using my Submagic captions?', a: 'Yes. Download the SRT from Submagic and import it into OpenCaptions to restyle it and burn it into a new export.' },
    ],
    sources: [
      { label: 'submagic.co/pricing', url: 'https://www.submagic.co/pricing' },
      { label: 'submagic.co/ai-caption', url: 'https://www.submagic.co/ai-caption' },
    ],
    guide: 'submagic',
  },
  {
    id: 'vs-opusclip',
    them: 'OpusClip',
    kicker: 'Head to head',
    h1: 'OpenCaptions vs OpusClip',
    lede: 'Both turn a long recording into short, captioned vertical clips with a virality score. OpusClip runs on credits in the cloud; OpenCaptions scores clips on your own device with no credits, no watermark and no expiry.',
    verdict:
      'Pick OpenCaptions to cut and caption clips from files you already have, for free and in private. Pick OpusClip if you need to paste YouTube or Zoom links, process multi-hour videos on servers, auto-post to social accounts or hand off to Premiere Pro.',
    rows: [
      { label: 'Price', them: `Starter $15/mo (monthly only); Pro $29/mo, or $14.50/mo billed yearly (${AS_OF})`, us: '$0, no plans, no credits', edge: 'us' },
      { label: 'Free plan', them: `60 credits a month, watermark, no editing, exports expire after 3 days (${AS_OF})`, us: 'Everything, no watermark, no expiry', edge: 'us' },
      { label: 'AI clip finding', them: 'ClipAnything with a virality score, in the cloud', us: 'AI Clips with a virality score and breakdown, hook titles and hashtags, on your device', edge: 'tie' },
      { label: 'Aspect ratios', them: '9:16 on Free and Starter; 9:16, 1:1 and 16:9 on Pro', us: '9:16, 1:1 and 16:9 with face tracking', edge: 'us' },
      { label: 'Filler and silence removal', them: 'Starter and up', us: 'Included', edge: 'us' },
      { label: 'Batch export of top clips', them: 'Yes', us: 'Yes, as separate MP4s', edge: 'tie' },
      { label: 'Import from YouTube, Zoom or Drive links', them: 'Yes', us: 'No, local files only', edge: 'them' },
      { label: 'Social scheduler, Premiere / Resolve XML, AI dubbing', them: 'Yes, on paid plans', us: 'Not on the main site', edge: 'them' },
      { ...SUBS_ROW, them: 'Not listed on the pricing page' },
      { ...PRIVATE_ROW, them: 'Uploaded to OpusClip’s cloud' },
      ACCOUNT_ROW,
      OPEN_ROW,
    ],
    theyWin: [
      'Paste a link from YouTube, Zoom or Google Drive instead of downloading the file first.',
      'Multi-hour videos are processed on servers, so your laptop’s memory never matters.',
      'A social scheduler, team workspaces, XML export to Premiere Pro and DaVinci Resolve, and AI dubbing.',
    ],
    weWin: [
      'No credits to run out of and nothing that expires: clip a podcast every day if you like.',
      'The scoring is explained: every clip shows the signals behind its score, so you can disagree with it.',
      'Your recording never leaves your device, and there is no account to create.',
      'Captions in 37 styles, a full transcript editor, pro audio cleanup and subtitle files in the same free tool.',
    ],
    switching: [
      'Download the source recording you uploaded to OpusClip.',
      'Open it in OpenCaptions, transcribe it, and run AI Clips from the AI panel.',
      'Reframe the best moments to 9:16 and batch-export them with no watermark.',
    ],
    faq: [
      { q: 'Are the clip scores as good as OpusClip’s?', a: 'They use different signals. OpenCaptions scores hook, complete thought, keywords, vocal energy and pace on your device and shows the breakdown. Treat both as a shortlist, not a verdict.' },
      { q: 'Is there a limit on how long my recording can be?', a: 'There is no fixed limit. Long recordings need more memory, so a desktop browser handles much longer files than a phone.' },
      { q: 'Can I paste a YouTube link?', a: 'No. OpenCaptions works only on files you have and never downloads videos from other platforms.' },
    ],
    sources: [{ label: 'opus.pro/pricing', url: 'https://www.opus.pro/pricing' }],
    guide: 'opusclip',
  },
  {
    id: 'vs-capcut',
    them: 'CapCut',
    kicker: 'Head to head',
    h1: 'OpenCaptions vs CapCut',
    lede: 'CapCut is a full video editor with a giant template library. OpenCaptions does one job, animated captions plus the cuts and reframing around them, and does it free, in the browser, with nothing uploaded and no Pro plan.',
    verdict:
      'Keep CapCut for general editing, templates and effects. Use OpenCaptions when what you need is auto captions: CapCut’s own Standard vs Pro guide lists the auto caption generator as a Pro feature, while OpenCaptions gives you captions, cuts and subtitle files for $0.',
    rows: [
      { label: 'Price', them: `Pro $19.99/mo or $179.99/yr; prices vary by region and platform (${AS_OF})`, us: '$0, no plans', edge: 'us' },
      { label: 'Auto captions on the free plan', them: 'Listed as Pro-only in CapCut’s own Standard vs Pro guide (23 Nov 2026); some accounts and regions report otherwise', us: 'Yes, everything is free', edge: 'us' },
      { label: 'What it is', them: 'All-round editor for desktop, mobile and web with templates, effects and stock media', us: 'Focused caption editor in the browser: captions, cuts, reframing, audio and export', edge: 'tie' },
      { label: 'General editing (multi-track, keyframes, effects)', them: 'Yes, extensive', us: 'Basic: cuts, B-roll lane, overlays, zooms', edge: 'them' },
      { label: 'Templates and stock library', them: 'Large library, many items Pro-gated', us: '37 caption styles; bring your own media', edge: 'them' },
      { label: 'Silence and filler-word cutting', them: 'Not listed on the page we checked', us: 'Included, plus edit-by-text and bad-take removal', edge: 'us' },
      { ...SUBS_ROW, them: 'Not listed on the page we checked' },
      { label: 'Bengali and Hindi interface', them: 'Many interface languages', us: 'English, Bengali and Hindi', edge: 'tie' },
      { label: 'Works offline in the browser', them: 'Desktop and mobile apps work offline for basic editing', us: 'Yes, as an installable web app', edge: 'tie' },
      { label: 'Install required', them: 'App, or the web editor with a login', us: 'No: open the page and drop a video', edge: 'us' },
      OPEN_ROW,
    ],
    theyWin: [
      'A complete editor: multi-track timeline, keyframes, chroma key, colour grading and a vast effects and template library.',
      'Native desktop and mobile apps, and 8K exports according to CapCut’s own guide.',
      'Generative AI tools (video and image generation, background removal) that OpenCaptions does not try to do.',
    ],
    weWin: [
      'Auto captions, silence cutting and subtitle downloads with no Pro plan and no region lottery.',
      'Nothing to install and no account: open a browser tab, drop a video, export.',
      'Open source under MIT, with no tracking, so you can read exactly what it does with your files.',
      'Use both: caption in OpenCaptions, then export a transparent caption overlay (WebM) or an SRT into CapCut.',
    ],
    switching: [
      'Export your edit from CapCut as an MP4 without captions.',
      'Open it in OpenCaptions, generate captions and pick a style.',
      'Export the captioned MP4, or a transparent overlay or SRT to bring back into CapCut.',
    ],
    faq: [
      { q: 'Are CapCut’s auto captions free?', a: 'It depends on where you look. CapCut’s Standard vs Pro guide (23 November 2026) lists the auto caption generator among Pro features; other CapCut pages still describe free captions, and users report it varies by account and region. OpenCaptions is free everywhere.' },
      { q: 'Can I use OpenCaptions together with CapCut?', a: 'Yes. Export an SRT file or a transparent caption overlay from OpenCaptions and lay it over your CapCut project.' },
      { q: 'Does OpenCaptions replace CapCut?', a: 'Not for general editing. It replaces the captioning part, and the pacing work around it, for free.' },
    ],
    sources: [
      { label: 'capcut.com: CapCut Standard vs Pro (23 Nov 2026)', url: 'https://www.capcut.com/resource/capcut-standard-vs-pro' },
      { label: 'capcut.com/pricing', url: 'https://www.capcut.com/pricing' },
    ],
  },
  {
    id: 'vs-veed',
    them: 'VEED',
    kicker: 'Head to head',
    h1: 'OpenCaptions vs VEED',
    lede: 'VEED is an online editor with subtitles, avatars and AI tools, priced per editor seat. Its free plan gives 10 minutes of auto subtitles a month, 720p watermarked exports and no subtitle downloads. OpenCaptions has no plan and no meter.',
    verdict:
      'Pick OpenCaptions for unlimited captions, watermark-free exports and subtitle files at $0, privately. Pick VEED if you need its screen recorder, AI avatars and dubbing, team review and hosting, or 4K exports, and want it all in the cloud.',
    rows: [
      { label: 'Price', them: `Creator $25/mo or $12.25/mo billed yearly ($147/yr); Pro $45/mo or $22.08/mo yearly ($265/yr); per editor seat (${AS_OF})`, us: '$0, no seats, no plans', edge: 'us' },
      { label: 'Free plan', them: `Watermark, 720p, exports up to 10 minutes, 50 AI credits a month (${AS_OF})`, us: 'Everything, no watermark', edge: 'us' },
      { label: 'Auto subtitles', them: '10 min/mo on Free; unlimited on paid plans with a 50 h/mo fair-use cap', us: 'Unlimited', edge: 'us' },
      { label: 'Download subtitle files', them: 'Not on Free; Creator and up', us: 'SRT, VTT, ASS and JSON, free', edge: 'us' },
      { label: 'Remove silences and filler words', them: 'Try once on Free; Creator and up', us: 'Included', edge: 'us' },
      { label: 'Subtitle styles', them: 'Limited on Free and Creator; unlimited on Pro', us: 'All 37 styles, custom fonts and brand kits', edge: 'us' },
      { label: 'Highest export', them: '720p Free, 1080p Creator, 4K Pro', us: '1080p at 24, 30 or 60 fps', edge: 'them' },
      { label: 'AI dubbing, avatars, screen recorder', them: 'Yes (dubbing 6 h/yr on Pro)', us: 'Not on the main site', edge: 'them' },
      { label: 'Subtitle translation', them: 'With AI credits', us: 'On-device, two-line subtitles, free', edge: 'us' },
      { ...PRIVATE_ROW, them: 'Uploaded to VEED’s cloud (1 GB upload limit on Free)' },
      ACCOUNT_ROW,
      OPEN_ROW,
    ],
    theyWin: [
      'A browser screen and camera recorder, AI avatars, voice cloning and AI dubbing.',
      'Team features: shared workspaces, review mode, branded video hosting and embeds.',
      '4K exports on Pro, and processing that does not depend on your own hardware.',
    ],
    weWin: [
      'No minutes to count: VEED’s free plan stops at 10 minutes of auto subtitles a month; OpenCaptions has no meter at all.',
      'Subtitle files are free, in four formats, where VEED’s free plan cannot download them.',
      'No per-seat pricing: a whole team, class or newsroom uses it for $0.',
      'Your footage stays on your device, and the code is open for anyone to check.',
    ],
    switching: [
      'Download your video (and, on a paid plan, your SRT) from VEED.',
      'Open the video in OpenCaptions and import the SRT, or generate new captions on-device.',
      'Restyle, cut and export with no watermark.',
    ],
    faq: [
      { q: 'Is VEED free?', a: 'VEED has a free plan with watermarked 720p exports up to 10 minutes and 10 minutes of auto subtitles a month (as of December 2026). OpenCaptions is free without those limits.' },
      { q: 'Can I translate subtitles like in VEED?', a: 'Yes. OpenCaptions translates captions on your device and can show the translation as a second line, with no credits.' },
      { q: 'Does OpenCaptions work for teams?', a: 'There are no seats or accounts, so anyone can use it. Share styles as brand-kit files. There is no shared cloud workspace.' },
    ],
    sources: [
      { label: 'veed.io/pricing', url: 'https://www.veed.io/pricing' },
      { label: 'veed.io/pricing/index.html.md', url: 'https://www.veed.io/pricing/index.html.md' },
    ],
  },
]

export function vsPage(id: string): VsPage {
  const p = VS_PAGES.find((v) => v.id === id)
  if (!p) throw new Error(`no vs page ${id}`)
  return p
}
