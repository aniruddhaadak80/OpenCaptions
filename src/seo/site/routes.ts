import type { SeoRoute } from '../routes'

/**
 * Company pages: the comparison hub and one page per competitor, the changelog and roadmap
 * (rendered from CHANGELOG.md and docs/ROADMAP.md), privacy and about. They are ordinary SEO
 * routes (prerendered, in the sitemap, with canonical, hreflang and an OG card) rendered by
 * src/seo/SitePage.tsx. The compare hub, privacy and about pages exist in English, Bengali and
 * Hindi; the others are English only.
 */
export type SitePageId = 'compare' | 'vs' | 'changelog' | 'roadmap' | 'privacy' | 'about'

const UPDATED = '2026-12-04'

export const SITE_ROUTES: SeoRoute[] = [
  {
    id: 'compare',
    path: 'compare/',
    locale: 'en',
    group: 'compare',
    kind: 'site',
    title: 'OpenCaptions vs Submagic, OpusClip, CapCut & VEED: 2026 Comparison',
    description:
      'Compare OpenCaptions with Submagic, OpusClip, CapCut and VEED: prices as of Dec 2026, free-plan limits, privacy and features. Free forever, private, open source.',
    name: 'Compare caption tools',
    ogTitle: 'OpenCaptions vs the paid caption tools',
    ogImage: 'compare.png',
    ogAlt: 'OpenCaptions compared with Submagic, OpusClip, CapCut and VEED',
    updated: UPDATED,
  },
  {
    id: 'compare-bn',
    path: 'bn/compare/',
    locale: 'bn',
    group: 'compare',
    kind: 'site',
    title: 'OpenCaptions বনাম Submagic, OpusClip, CapCut ও VEED: তুলনা',
    description:
      'OpenCaptions-এর সঙ্গে Submagic, OpusClip, CapCut ও VEED-এর তুলনা: ডিসেম্বর ২০২৬-এর দাম, ফ্রি প্ল্যানের সীমা, প্রাইভেসি ও ফিচার। চিরকাল ফ্রি, প্রাইভেট, ওপেন সোর্স।',
    name: 'ক্যাপশন টুলের তুলনা',
    ogTitle: 'OpenCaptions বনাম পেইড ক্যাপশন টুল',
    ogImage: 'compare-bn.png',
    ogAlt: 'Submagic, OpusClip, CapCut ও VEED-এর সঙ্গে OpenCaptions-এর তুলনা',
    updated: UPDATED,
  },
  {
    id: 'compare-hi',
    path: 'hi/compare/',
    locale: 'hi',
    group: 'compare',
    kind: 'site',
    title: 'OpenCaptions बनाम Submagic, OpusClip, CapCut और VEED: तुलना',
    description:
      'OpenCaptions की Submagic, OpusClip, CapCut और VEED से तुलना: दिसंबर 2026 की क़ीमतें, फ़्री प्लान की सीमाएँ, प्राइवेसी और फ़ीचर। हमेशा मुफ़्त, प्राइवेट, ओपन सोर्स।',
    name: 'कैप्शन टूल की तुलना',
    ogTitle: 'OpenCaptions बनाम पेड कैप्शन टूल',
    ogImage: 'compare-hi.png',
    ogAlt: 'Submagic, OpusClip, CapCut और VEED से OpenCaptions की तुलना',
    updated: UPDATED,
  },
  {
    id: 'vs-submagic',
    path: 'vs/submagic/',
    locale: 'en',
    group: 'vs-submagic',
    kind: 'site',
    title: 'OpenCaptions vs Submagic: Feature-by-Feature Comparison (Dec 2026)',
    description:
      'OpenCaptions vs Submagic side by side: price, video limits, caption styles, silence cutting, export quality and privacy. Submagic prices as of Dec 2026, with sources.',
    name: 'OpenCaptions vs Submagic',
    ogTitle: 'OpenCaptions vs Submagic, feature by feature',
    ogImage: 'vs-submagic.png',
    ogAlt: 'OpenCaptions vs Submagic: $0 and on-device against a paid cloud plan',
    updated: UPDATED,
  },
  {
    id: 'vs-opusclip',
    path: 'vs/opusclip/',
    locale: 'en',
    group: 'vs-opusclip',
    kind: 'site',
    title: 'OpenCaptions vs OpusClip: AI Clips, Captions & Price (Dec 2026)',
    description:
      'OpenCaptions vs OpusClip side by side: AI clip finding, virality scores, credits, watermarks, aspect ratios and privacy. OpusClip prices as of Dec 2026, with sources.',
    name: 'OpenCaptions vs OpusClip',
    ogTitle: 'OpenCaptions vs OpusClip, feature by feature',
    ogImage: 'vs-opusclip.png',
    ogAlt: 'OpenCaptions vs OpusClip: on-device AI clips with no credits',
    updated: UPDATED,
  },
  {
    id: 'vs-capcut',
    path: 'vs/capcut/',
    locale: 'en',
    group: 'vs-capcut',
    kind: 'site',
    title: 'OpenCaptions vs CapCut: Free Auto Captions Compared (Dec 2026)',
    description:
      'OpenCaptions vs CapCut for auto captions: what CapCut puts behind Pro, price as of Dec 2026, privacy, subtitle files and open source. Honest, sourced comparison.',
    name: 'OpenCaptions vs CapCut',
    ogTitle: 'OpenCaptions vs CapCut for auto captions',
    ogImage: 'vs-capcut.png',
    ogAlt: 'OpenCaptions vs CapCut: free auto captions without a Pro plan',
    updated: UPDATED,
  },
  {
    id: 'vs-veed',
    path: 'vs/veed/',
    locale: 'en',
    group: 'vs-veed',
    kind: 'site',
    title: 'OpenCaptions vs VEED: Subtitles, Watermarks & Price (Dec 2026)',
    description:
      'OpenCaptions vs VEED side by side: auto-subtitle minutes, 720p watermarked free exports, subtitle downloads, privacy and price as of Dec 2026, from VEED’s own pages.',
    name: 'OpenCaptions vs VEED',
    ogTitle: 'OpenCaptions vs VEED, feature by feature',
    ogImage: 'vs-veed.png',
    ogAlt: 'OpenCaptions vs VEED: no watermark and no subtitle minutes',
    updated: UPDATED,
  },
  {
    id: 'changelog',
    path: 'changelog/',
    locale: 'en',
    group: 'changelog',
    kind: 'site',
    title: 'Changelog: What’s New in OpenCaptions',
    description:
      'Every OpenCaptions release and what changed: new caption styles, AI features, audio tools, exports and fixes. Rendered from CHANGELOG.md in the open-source repository.',
    name: 'Changelog',
    ogTitle: 'What’s new in OpenCaptions',
    ogImage: 'changelog.png',
    ogAlt: 'OpenCaptions changelog: every release and what changed',
    updated: UPDATED,
  },
  {
    id: 'roadmap',
    path: 'roadmap/',
    locale: 'en',
    group: 'roadmap',
    kind: 'site',
    title: 'Roadmap: What OpenCaptions Is Building Next',
    description:
      'What is being built next in OpenCaptions, how items are ranked, what has shipped and what is out of scope. Rendered from docs/ROADMAP.md, open to contributions.',
    name: 'Roadmap',
    ogTitle: 'What OpenCaptions is building next',
    ogImage: 'roadmap.png',
    ogAlt: 'OpenCaptions roadmap: next up, shipped and non-goals',
    updated: UPDATED,
  },
  {
    id: 'privacy',
    path: 'privacy/',
    locale: 'en',
    group: 'privacy',
    kind: 'site',
    title: 'Privacy: Your Video Never Leaves Your Device | OpenCaptions',
    description:
      'OpenCaptions uploads nothing: no account, no cookies, no analytics. What runs where, what the browser downloads, what it stores locally and how to delete it.',
    name: 'Privacy',
    ogTitle: 'Privacy: nothing is uploaded, ever',
    ogImage: 'privacy.png',
    ogAlt: 'OpenCaptions privacy: 0 bytes of your video uploaded',
    updated: UPDATED,
  },
  {
    id: 'privacy-bn',
    path: 'bn/privacy/',
    locale: 'bn',
    group: 'privacy',
    kind: 'site',
    title: 'প্রাইভেসি: আপনার ভিডিও আপনার ডিভাইসেই থাকে | OpenCaptions',
    description:
      'OpenCaptions কিছুই আপলোড করে না: অ্যাকাউন্ট, কুকি বা অ্যানালিটিক্স নেই। কী কোথায় চলে, ব্রাউজার কী ডাউনলোড করে, কী লোকালি রাখে আর কীভাবে মুছবেন।',
    name: 'প্রাইভেসি',
    ogTitle: 'প্রাইভেসি: কিছুই আপলোড হয় না',
    ogImage: 'privacy-bn.png',
    ogAlt: 'OpenCaptions প্রাইভেসি: আপনার ভিডিওর ০ বাইট আপলোড হয়',
    updated: UPDATED,
  },
  {
    id: 'privacy-hi',
    path: 'hi/privacy/',
    locale: 'hi',
    group: 'privacy',
    kind: 'site',
    title: 'प्राइवेसी: आपका वीडियो आपके डिवाइस पर ही रहता है | OpenCaptions',
    description:
      'OpenCaptions कुछ भी अपलोड नहीं करता: न अकाउंट, न कुकी, न एनालिटिक्स। क्या कहाँ चलता है, ब्राउज़र क्या डाउनलोड करता है, क्या लोकल रखता है और उसे कैसे मिटाएँ।',
    name: 'प्राइवेसी',
    ogTitle: 'प्राइवेसी: कुछ भी अपलोड नहीं होता',
    ogImage: 'privacy-hi.png',
    ogAlt: 'OpenCaptions प्राइवेसी: आपके वीडियो का 0 बाइट अपलोड होता है',
    updated: UPDATED,
  },
  {
    id: 'about',
    path: 'about/',
    locale: 'en',
    group: 'about',
    kind: 'site',
    title: 'About OpenCaptions: Built in the Open from West Bengal',
    description:
      'OpenCaptions is a free, open-source caption editor built by Aniruddha Adak in West Bengal, India. Why it exists, how it stays free, and how to contribute.',
    name: 'About',
    ogTitle: 'About OpenCaptions',
    ogImage: 'about.png',
    ogAlt: 'About OpenCaptions: open source, built in West Bengal',
    updated: UPDATED,
  },
  {
    id: 'about-bn',
    path: 'bn/about/',
    locale: 'bn',
    group: 'about',
    kind: 'site',
    title: 'OpenCaptions সম্পর্কে: পশ্চিমবঙ্গ থেকে, সবার জন্য খোলা',
    description:
      'OpenCaptions একটি ফ্রি, ওপেন-সোর্স ক্যাপশন এডিটর, পশ্চিমবঙ্গের অনিরুদ্ধ আদকের তৈরি। কেন এটা বানানো, কীভাবে ফ্রি থাকে আর কীভাবে অবদান রাখবেন।',
    name: 'আমাদের কথা',
    ogTitle: 'OpenCaptions সম্পর্কে',
    ogImage: 'about-bn.png',
    ogAlt: 'OpenCaptions সম্পর্কে: ওপেন সোর্স, পশ্চিমবঙ্গে তৈরি',
    updated: UPDATED,
  },
  {
    id: 'about-hi',
    path: 'hi/about/',
    locale: 'hi',
    group: 'about',
    kind: 'site',
    title: 'OpenCaptions के बारे में: पश्चिम बंगाल से, सबके लिए खुला',
    description:
      'OpenCaptions एक मुफ़्त, ओपन-सोर्स कैप्शन एडिटर है, जिसे पश्चिम बंगाल के अनिरुद्ध आदक ने बनाया। यह क्यों बना, मुफ़्त कैसे रहता है और योगदान कैसे दें।',
    name: 'हमारे बारे में',
    ogTitle: 'OpenCaptions के बारे में',
    ogImage: 'about-hi.png',
    ogAlt: 'OpenCaptions के बारे में: ओपन सोर्स, पश्चिम बंगाल में बना',
    updated: UPDATED,
  },
]

/** Which page layout a site route uses: its id without the locale suffix ('vs-*' share one). */
export function sitePageOf(id: string): SitePageId {
  const base = id.replace(/-(bn|hi)$/, '')
  if (base.startsWith('vs-')) return 'vs'
  return base as SitePageId
}

/** The page a site route sits under in the breadcrumb (vs pages sit under the compare hub). */
export function parentOf(id: string): string | null {
  return id.startsWith('vs-') ? 'compare' : null
}
