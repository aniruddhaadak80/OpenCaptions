import type { SeoLocale } from '../routes'
import { AS_OF } from './vs'

/**
 * Text of the compare hub, privacy and about pages in English, Bengali and Hindi. Plain text only:
 * it is rendered as React text, never as HTML. Links point at a route id (`to`) or an absolute
 * https URL (`href`).
 */
export interface SiteLink {
  label: string
  to?: string
  href?: string
}

export interface SiteSection {
  id: string
  title: string
  paras: string[]
  bullets?: string[]
  links?: SiteLink[]
}

export interface ProsePage {
  kicker: string
  h1: string
  lede: string
  sections: SiteSection[]
  faqTitle?: string
  faq?: { q: string; a: string }[]
}

export interface CompareHub extends ProsePage {
  pillars: { title: string; body: string }[]
  tableTitle: string
  tableLede: string
  cols: { tool: string; price: string; free: string; video: string }
  rows: { id: string; tool: string; price: string; free: string; video: string }[]
  us: { price: string; free: string; video: string }
  cardsTitle: string
  cardCta: string
  /** Shown on the cards when the page they open is in English only. */
  inEnglish: string
  sourcesLabel: string
}

const REPO = 'https://github.com/aniruddhaadak80/OpenCaptions'

export const COMPARE_SOURCES = [
  { label: 'submagic.co/pricing', url: 'https://www.submagic.co/pricing' },
  { label: 'opus.pro/pricing', url: 'https://www.opus.pro/pricing' },
  { label: 'CapCut Standard vs Pro', url: 'https://www.capcut.com/resource/capcut-standard-vs-pro' },
  { label: 'veed.io/pricing', url: 'https://www.veed.io/pricing' },
]

export const COMPARE: Record<SeoLocale, CompareHub> = {
  en: {
    kicker: 'Compare',
    h1: 'OpenCaptions vs the paid caption tools',
    lede: 'How a free, open-source caption editor that runs in your browser stacks up against Submagic, OpusClip, CapCut and VEED: prices, free-plan limits, privacy and features, with every figure linked to its source.',
    pillars: [
      { title: 'Free forever', body: 'No plans, no credits, no seats, no watermark. Your device does the work, so there is no server bill to pass on.' },
      { title: 'Private by design', body: 'Your video is read, transcribed and exported inside the browser tab. Zero bytes of it are uploaded, and there is no account.' },
      { title: 'Open source', body: 'Every line is on GitHub under the MIT licence. Read it, self-host it, fork it, or send a fix.' },
    ],
    tableTitle: 'Price and free plan at a glance',
    tableLede: `Cheapest paid plan in USD for the default market, ${AS_OF}. Vendors localise and change prices, so check their pages before you buy.`,
    cols: { tool: 'Tool', price: 'Cheapest paid plan', free: 'Free plan', video: 'Your video' },
    rows: [
      { id: 'vs-submagic', tool: 'Submagic', price: `$12/mo billed yearly, or $19 monthly (${AS_OF})`, free: 'Trial; video export needs a paid plan', video: 'Uploaded to its cloud' },
      { id: 'vs-opusclip', tool: 'OpusClip', price: `$15/mo Starter, or Pro at $14.50/mo yearly (${AS_OF})`, free: '60 credits/mo, watermark, exports expire in 3 days', video: 'Uploaded to its cloud' },
      { id: 'vs-capcut', tool: 'CapCut', price: `Pro $19.99/mo or $179.99/yr (${AS_OF})`, free: 'Free editor; auto captions listed as Pro', video: 'App or web editor with a login' },
      { id: 'vs-veed', tool: 'VEED', price: `$12.25/mo billed yearly, or $25 monthly, per seat (${AS_OF})`, free: '720p, watermark, 10 min of subtitles a month', video: 'Uploaded to its cloud' },
    ],
    us: { price: '$0, no plans', free: 'Everything, no watermark', video: 'Never leaves your device' },
    cardsTitle: 'Detailed comparisons',
    cardCta: 'Read the comparison',
    inEnglish: 'In English',
    sourcesLabel: `Sources (public pages, USD), ${AS_OF}:`,
    sections: [
      {
        id: 'how-we-compare',
        title: 'How we compare',
        paras: [
          'Every competitor figure on these pages was read on the vendor’s own public pricing or help page in December 2026 and is linked next to the table. When a vendor’s own pages disagree with each other, we say so instead of picking the number that flatters us.',
          'We compare what a creator actually gets: what the free plan can export, how many videos and minutes a plan allows, where the footage goes, and whether you can take your subtitles with you.',
        ],
      },
      {
        id: 'when-to-pay',
        title: 'When a paid tool is the better choice',
        paras: [
          'OpenCaptions does captions, cuts, reframing, audio cleanup and export very well, on your own hardware. A paid cloud tool is worth it if you need stock media libraries, AI avatars, dubbing or eye-contact correction today, 4K exports, team workspaces with review and hosting, or processing that does not depend on your laptop. Each comparison page lists exactly where the other tool wins.',
        ],
      },
    ],
    faqTitle: 'Comparison questions',
    faq: [
      { q: 'Is OpenCaptions really free, or is there a catch?', a: 'It is free with no catch: no paid tier, no credits, no watermark and no account. It runs on your device, so it costs nothing to serve. The code is MIT licensed.' },
      { q: 'How often are these prices checked?', a: 'The figures are dated on every page. They were last read on the vendors’ public pages in December 2026.' },
      { q: 'Which tool has the best captions?', a: 'All of them use Whisper-class speech recognition, so accuracy is similar. The differences are price, limits, privacy and the extras around the captions.' },
    ],
  },
  bn: {
    kicker: 'তুলনা',
    h1: 'OpenCaptions বনাম পেইড ক্যাপশন টুল',
    lede: 'ব্রাউজারে চলা একটি ফ্রি, ওপেন-সোর্স ক্যাপশন এডিটর Submagic, OpusClip, CapCut আর VEED-এর তুলনায় কেমন: দাম, ফ্রি প্ল্যানের সীমা, প্রাইভেসি আর ফিচার। প্রতিটি সংখ্যার পাশে তার সূত্রের লিংক আছে।',
    pillars: [
      { title: 'চিরকাল ফ্রি', body: 'কোনো প্ল্যান, ক্রেডিট, সিট বা ওয়াটারমার্ক নেই। কাজটা আপনার ডিভাইস করে, তাই সার্ভারের কোনো বিল নেই যা আপনার ঘাড়ে চাপবে।' },
      { title: 'প্রাইভেসি শুরু থেকেই', body: 'আপনার ভিডিও ব্রাউজার ট্যাবের ভেতরেই পড়া, ট্রান্সক্রাইব ও এক্সপোর্ট হয়। এর একটি বাইটও আপলোড হয় না, আর কোনো অ্যাকাউন্ট লাগে না।' },
      { title: 'ওপেন সোর্স', body: 'প্রতিটি লাইন MIT লাইসেন্সে GitHub-এ আছে। পড়ুন, নিজে হোস্ট করুন, ফর্ক করুন বা একটা ফিক্স পাঠান।' },
    ],
    tableTitle: 'এক নজরে দাম ও ফ্রি প্ল্যান',
    tableLede: 'ডিফল্ট মার্কেটের সবচেয়ে সস্তা পেইড প্ল্যান, USD-তে, ডিসেম্বর ২০২৬ অনুযায়ী (as of Dec 2026)। কোম্পানিগুলো দেশ অনুযায়ী দাম বদলায়, তাই কেনার আগে তাদের পেজ দেখে নিন।',
    cols: { tool: 'টুল', price: 'সবচেয়ে সস্তা পেইড প্ল্যান', free: 'ফ্রি প্ল্যান', video: 'আপনার ভিডিও' },
    rows: [
      { id: 'vs-submagic', tool: 'Submagic', price: `বছরে বিল হলে $12/মাস, মাসিক $19 (${AS_OF})`, free: 'শুধু ট্রায়াল; ভিডিও এক্সপোর্টে পেইড প্ল্যান লাগে', video: 'তাদের ক্লাউডে আপলোড হয়' },
      { id: 'vs-opusclip', tool: 'OpusClip', price: `Starter $15/মাস, বা বছরে বিল হলে Pro $14.50/মাস (${AS_OF})`, free: 'মাসে ৬০ ক্রেডিট, ওয়াটারমার্ক, এক্সপোর্ট ৩ দিনে মুছে যায়', video: 'তাদের ক্লাউডে আপলোড হয়' },
      { id: 'vs-capcut', tool: 'CapCut', price: `Pro $19.99/মাস বা $179.99/বছর (${AS_OF})`, free: 'ফ্রি এডিটর; অটো ক্যাপশন Pro-তে তালিকাভুক্ত', video: 'অ্যাপ বা লগইন করা ওয়েব এডিটর' },
      { id: 'vs-veed', tool: 'VEED', price: `বছরে বিল হলে $12.25/মাস, মাসিক $25, প্রতি সিট (${AS_OF})`, free: '720p, ওয়াটারমার্ক, মাসে ১০ মিনিট সাবটাইটেল', video: 'তাদের ক্লাউডে আপলোড হয়' },
    ],
    us: { price: '$0, কোনো প্ল্যান নেই', free: 'সব ফিচার, ওয়াটারমার্ক নেই', video: 'কখনো আপনার ডিভাইস ছাড়ে না' },
    cardsTitle: 'বিস্তারিত তুলনা',
    cardCta: 'তুলনাটি পড়ুন',
    inEnglish: 'ইংরেজিতে',
    sourcesLabel: 'সূত্র (পাবলিক পেজ, USD), ডিসেম্বর ২০২৬ অনুযায়ী (as of Dec 2026):',
    sections: [
      {
        id: 'how-we-compare',
        title: 'আমরা কীভাবে তুলনা করি',
        paras: [
          'এই পেজগুলোর প্রতিটি প্রতিযোগীর তথ্য ডিসেম্বর ২০২৬-এ সেই কোম্পানির নিজস্ব পাবলিক প্রাইসিং বা হেল্প পেজ থেকে পড়া, আর টেবিলের পাশেই তার লিংক দেওয়া আছে। কোনো কোম্পানির নিজের পেজগুলোতেই তথ্য না মিললে আমরা সেটা খোলাখুলি বলি, নিজেদের সুবিধার সংখ্যাটা বেছে নিই না।',
          'আমরা দেখি একজন ক্রিয়েটর আসলে কী পান: ফ্রি প্ল্যানে কী এক্সপোর্ট করা যায়, একটা প্ল্যানে কতগুলো ভিডিও আর কত মিনিট চলে, ফুটেজ কোথায় যায়, আর সাবটাইটেল ফাইল নিজের কাছে রাখা যায় কিনা।',
        ],
      },
      {
        id: 'when-to-pay',
        title: 'কখন পেইড টুলই ভালো',
        paras: [
          'OpenCaptions আপনার নিজের ডিভাইসে ক্যাপশন, কাট, রিফ্রেম, অডিও পরিষ্কার আর এক্সপোর্ট খুব ভালোভাবে করে। কিন্তু আপনার যদি আজই স্টক মিডিয়া লাইব্রেরি, AI অ্যাভাটার, ডাবিং বা আই-কন্ট্যাক্ট ঠিক করা, 4K এক্সপোর্ট, টিম ওয়ার্কস্পেস, বা ল্যাপটপের ওপর নির্ভর না করা প্রসেসিং দরকার হয়, তাহলে পেইড ক্লাউড টুল কাজের। প্রতিটি তুলনার পেজে স্পষ্ট লেখা আছে কোথায় অন্য টুলটি এগিয়ে।',
        ],
      },
    ],
    faqTitle: 'তুলনা নিয়ে প্রশ্ন',
    faq: [
      { q: 'OpenCaptions কি সত্যিই ফ্রি, নাকি কোনো শর্ত আছে?', a: 'কোনো শর্ত ছাড়াই ফ্রি: পেইড টিয়ার, ক্রেডিট, ওয়াটারমার্ক বা অ্যাকাউন্ট নেই। এটা আপনার ডিভাইসে চলে, তাই চালাতে কোনো খরচ নেই। কোড MIT লাইসেন্সে।' },
      { q: 'এই দামগুলো কত দিন পর পর দেখা হয়?', a: 'প্রতিটি পেজে তারিখ দেওয়া আছে। শেষবার ডিসেম্বর ২০২৬-এ কোম্পানিগুলোর পাবলিক পেজ থেকে পড়া হয়েছে।' },
      { q: 'কোন টুলের ক্যাপশন সবচেয়ে ভালো?', a: 'সবাই Whisper-ধরনের স্পিচ রিকগনিশন ব্যবহার করে, তাই নির্ভুলতা কাছাকাছি। পার্থক্য দামে, সীমায়, প্রাইভেসিতে আর ক্যাপশনের চারপাশের বাড়তি ফিচারে।' },
    ],
  },
  hi: {
    kicker: 'तुलना',
    h1: 'OpenCaptions बनाम पेड कैप्शन टूल',
    lede: 'ब्राउज़र में चलने वाला एक मुफ़्त, ओपन-सोर्स कैप्शन एडिटर Submagic, OpusClip, CapCut और VEED के मुक़ाबले कैसा है: क़ीमत, फ़्री प्लान की सीमाएँ, प्राइवेसी और फ़ीचर। हर आँकड़े के साथ उसके स्रोत का लिंक है।',
    pillars: [
      { title: 'हमेशा मुफ़्त', body: 'न प्लान, न क्रेडिट, न सीट, न वॉटरमार्क। काम आपका डिवाइस करता है, इसलिए सर्वर का कोई बिल नहीं जो आप पर डाला जाए।' },
      { title: 'शुरू से प्राइवेट', body: 'आपका वीडियो ब्राउज़र टैब के अंदर ही पढ़ा, ट्रांसक्राइब और एक्सपोर्ट होता है। उसका एक भी बाइट अपलोड नहीं होता, और कोई अकाउंट नहीं चाहिए।' },
      { title: 'ओपन सोर्स', body: 'हर लाइन MIT लाइसेंस के तहत GitHub पर है। पढ़िए, ख़ुद होस्ट कीजिए, फ़ोर्क कीजिए या कोई फ़िक्स भेजिए।' },
    ],
    tableTitle: 'एक नज़र में क़ीमत और फ़्री प्लान',
    tableLede: 'डिफ़ॉल्ट मार्केट का सबसे सस्ता पेड प्लान, USD में, दिसंबर 2026 के अनुसार (as of Dec 2026)। कंपनियाँ देश के हिसाब से क़ीमतें बदलती हैं, इसलिए ख़रीदने से पहले उनका पेज देख लें।',
    cols: { tool: 'टूल', price: 'सबसे सस्ता पेड प्लान', free: 'फ़्री प्लान', video: 'आपका वीडियो' },
    rows: [
      { id: 'vs-submagic', tool: 'Submagic', price: `सालाना बिल पर $12/महीना, या मासिक $19 (${AS_OF})`, free: 'सिर्फ़ ट्रायल; वीडियो एक्सपोर्ट के लिए पेड प्लान चाहिए', video: 'उनके क्लाउड पर अपलोड होता है' },
      { id: 'vs-opusclip', tool: 'OpusClip', price: `Starter $15/महीना, या सालाना बिल पर Pro $14.50/महीना (${AS_OF})`, free: 'महीने में 60 क्रेडिट, वॉटरमार्क, एक्सपोर्ट 3 दिन में ख़त्म', video: 'उनके क्लाउड पर अपलोड होता है' },
      { id: 'vs-capcut', tool: 'CapCut', price: `Pro $19.99/महीना या $179.99/साल (${AS_OF})`, free: 'फ़्री एडिटर; ऑटो कैप्शन Pro में सूचीबद्ध', video: 'ऐप या लॉगिन वाला वेब एडिटर' },
      { id: 'vs-veed', tool: 'VEED', price: `सालाना बिल पर $12.25/महीना, या मासिक $25, प्रति सीट (${AS_OF})`, free: '720p, वॉटरमार्क, महीने में 10 मिनट सबटाइटल', video: 'उनके क्लाउड पर अपलोड होता है' },
    ],
    us: { price: '$0, कोई प्लान नहीं', free: 'सब कुछ, बिना वॉटरमार्क', video: 'कभी आपका डिवाइस नहीं छोड़ता' },
    cardsTitle: 'विस्तृत तुलना',
    cardCta: 'तुलना पढ़ें',
    inEnglish: 'अंग्रेज़ी में',
    sourcesLabel: 'स्रोत (पब्लिक पेज, USD), दिसंबर 2026 के अनुसार (as of Dec 2026):',
    sections: [
      {
        id: 'how-we-compare',
        title: 'हम तुलना कैसे करते हैं',
        paras: [
          'इन पेजों पर हर प्रतिस्पर्धी का आँकड़ा दिसंबर 2026 में उसी कंपनी के अपने पब्लिक प्राइसिंग या हेल्प पेज से पढ़ा गया है, और टेबल के पास उसका लिंक दिया है। जब किसी कंपनी के अपने ही पेज आपस में मेल नहीं खाते, तो हम यह साफ़ बताते हैं, अपने फ़ायदे वाला आँकड़ा नहीं चुनते।',
          'हम वही देखते हैं जो एक क्रिएटर को सच में मिलता है: फ़्री प्लान से क्या एक्सपोर्ट होता है, एक प्लान में कितने वीडियो और कितने मिनट चलते हैं, फ़ुटेज कहाँ जाती है, और क्या आप अपनी सबटाइटल फ़ाइलें साथ ले जा सकते हैं।',
        ],
      },
      {
        id: 'when-to-pay',
        title: 'कब पेड टूल बेहतर है',
        paras: [
          'OpenCaptions आपके अपने डिवाइस पर कैप्शन, कट, रीफ़्रेम, ऑडियो की सफ़ाई और एक्सपोर्ट बहुत अच्छे से करता है। लेकिन अगर आपको आज ही स्टॉक मीडिया लाइब्रेरी, AI अवतार, डबिंग या आई-कॉन्टैक्ट सुधार, 4K एक्सपोर्ट, टीम वर्कस्पेस, या आपके लैपटॉप पर निर्भर न रहने वाली प्रोसेसिंग चाहिए, तो पेड क्लाउड टूल काम का है। हर तुलना पेज पर साफ़ लिखा है कि दूसरा टूल कहाँ आगे है।',
        ],
      },
    ],
    faqTitle: 'तुलना से जुड़े सवाल',
    faq: [
      { q: 'क्या OpenCaptions सच में मुफ़्त है, या कोई शर्त है?', a: 'बिना किसी शर्त के मुफ़्त: न पेड टियर, न क्रेडिट, न वॉटरमार्क, न अकाउंट। यह आपके डिवाइस पर चलता है, इसलिए इसे चलाने का कोई ख़र्च नहीं। कोड MIT लाइसेंस में है।' },
      { q: 'ये क़ीमतें कितनी बार जाँची जाती हैं?', a: 'हर पेज पर तारीख़ दी गई है। आख़िरी बार दिसंबर 2026 में कंपनियों के पब्लिक पेजों से पढ़ी गईं।' },
      { q: 'किस टूल के कैप्शन सबसे अच्छे हैं?', a: 'सभी Whisper जैसी स्पीच रिकग्निशन इस्तेमाल करते हैं, इसलिए सटीकता लगभग बराबर है। फ़र्क़ क़ीमत, सीमाओं, प्राइवेसी और कैप्शन के आसपास के अतिरिक्त फ़ीचर में है।' },
    ],
  },
}

export const PRIVACY: Record<SeoLocale, ProsePage> = {
  en: {
    kicker: 'Privacy',
    h1: 'Your video never leaves your device',
    lede: 'OpenCaptions is a static website that runs entirely in your browser. There is no server that receives your media, no account, no cookies and no analytics. This page explains exactly what happens to your files and what the browser stores.',
    sections: [
      {
        id: 'summary',
        title: 'The short version',
        paras: ['Nothing you open in OpenCaptions is uploaded. Transcription, editing, rendering and export all happen inside your browser tab, on your own processor and graphics card.'],
        bullets: ['0 bytes of your video, audio or transcript are sent anywhere', 'No sign-up, no login, no email address', 'No cookies, no analytics, no tracking pixels, no ads', 'Works offline once installed'],
      },
      {
        id: 'downloads',
        title: 'What your browser downloads',
        paras: [
          'Opening the site downloads the app itself (HTML, JavaScript, styles, fonts and icons) from GitHub Pages or whichever host serves it. The first time you generate captions, the browser downloads a Whisper speech model from the Hugging Face model hub; optional AI features (translation, clip titles, face tracking, noise removal) download their own models the first time you use them. These are one-way downloads: your media is never sent back.',
          'Like any web server, the host can see the request for each file, including your IP address, under its own privacy policy. OpenCaptions adds no tracking of its own on top.',
        ],
        links: [
          { label: 'GitHub privacy statement', href: 'https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement' },
          { label: 'Hugging Face privacy policy', href: 'https://huggingface.co/privacy' },
        ],
      },
      {
        id: 'storage',
        title: 'What is stored on your device',
        paras: [
          'To let you pick up where you left off, the browser keeps your recent projects, custom fonts, brand kits and downloaded models in its own storage (IndexedDB and the Cache API) on your device. Small settings such as theme, language and whether you have seen the editor tour are kept in localStorage.',
        ],
      },
      {
        id: 'delete',
        title: 'How to delete everything',
        paras: [
          'Delete single projects from the dashboard on the home page. To remove everything, including cached models, clear the site data for this website in your browser settings (in Chrome: the padlock icon in the address bar, then Site settings, then Delete data). Uninstalling the installed app does the same.',
        ],
      },
      {
        id: 'offline',
        title: 'Works offline',
        paras: [
          'OpenCaptions is an installable web app. After the first visit and the first model download, a service worker serves the app from your device, so you can caption and export with no connection at all, on a train, in a hostel or on a plane.',
        ],
      },
      {
        id: 'verify',
        title: 'Check it yourself',
        paras: [
          'The full source code is public under the MIT licence. Open your browser’s developer tools, switch to the Network tab and export a video: you will see model downloads but no uploads. You can also self-host the static files on your own server.',
        ],
        links: [
          { label: 'Source code on GitHub', href: REPO },
          { label: 'Self-hosting guide', href: `${REPO}/blob/main/docs/SELF_HOSTING.md` },
          { label: 'Report a security issue', href: `${REPO}/blob/main/SECURITY.md` },
        ],
      },
    ],
  },
  bn: {
    kicker: 'প্রাইভেসি',
    h1: 'আপনার ভিডিও কখনো আপনার ডিভাইস ছাড়ে না',
    lede: 'OpenCaptions একটি স্ট্যাটিক ওয়েবসাইট, যা পুরোটাই আপনার ব্রাউজারে চলে। আপনার মিডিয়া গ্রহণ করার কোনো সার্ভার নেই, কোনো অ্যাকাউন্ট, কুকি বা অ্যানালিটিক্স নেই। এই পেজে স্পষ্ট করে বলা আছে আপনার ফাইলের কী হয় আর ব্রাউজার কী রাখে।',
    sections: [
      {
        id: 'summary',
        title: 'সংক্ষেপে',
        paras: ['OpenCaptions-এ আপনি যা খোলেন তার কিছুই আপলোড হয় না। ট্রান্সক্রিপশন, এডিটিং, রেন্ডারিং আর এক্সপোর্ট সবই আপনার ব্রাউজার ট্যাবের ভেতরে, আপনার নিজের প্রসেসর আর গ্রাফিক্স কার্ডে হয়।'],
        bullets: ['আপনার ভিডিও, অডিও বা ট্রান্সক্রিপ্টের ০ বাইট কোথাও পাঠানো হয়', 'সাইন-আপ, লগইন বা ইমেল ঠিকানা লাগে না', 'কুকি, অ্যানালিটিক্স, ট্র্যাকিং পিক্সেল বা বিজ্ঞাপন নেই', 'ইনস্টল করার পর অফলাইনেও চলে'],
      },
      {
        id: 'downloads',
        title: 'আপনার ব্রাউজার কী ডাউনলোড করে',
        paras: [
          'সাইট খুললে GitHub Pages বা যে হোস্ট এটা সার্ভ করছে সেখান থেকে অ্যাপটি নিজে (HTML, JavaScript, স্টাইল, ফন্ট আর আইকন) ডাউনলোড হয়। প্রথমবার ক্যাপশন তৈরি করলে ব্রাউজার Hugging Face মডেল হাব থেকে একটি Whisper স্পিচ মডেল নামায়; অনুবাদ, ক্লিপ টাইটেল, ফেস ট্র্যাকিং বা নয়েজ রিমুভালের মতো ঐচ্ছিক AI ফিচার প্রথম ব্যবহারে নিজেদের মডেল নামায়। এগুলো একমুখী ডাউনলোড: আপনার মিডিয়া কখনো ফেরত পাঠানো হয় না।',
          'যেকোনো ওয়েব সার্ভারের মতো হোস্টও প্রতিটি ফাইলের অনুরোধ, আপনার IP ঠিকানা সহ, নিজের প্রাইভেসি নীতি অনুযায়ী দেখতে পারে। OpenCaptions তার ওপরে নিজের কোনো ট্র্যাকিং যোগ করে না।',
        ],
        links: [
          { label: 'GitHub প্রাইভেসি স্টেটমেন্ট (ইংরেজি)', href: 'https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement' },
          { label: 'Hugging Face প্রাইভেসি নীতি (ইংরেজি)', href: 'https://huggingface.co/privacy' },
        ],
      },
      {
        id: 'storage',
        title: 'আপনার ডিভাইসে কী রাখা হয়',
        paras: [
          'যেখানে থেমেছিলেন সেখান থেকে শুরু করার জন্য ব্রাউজার আপনার সাম্প্রতিক প্রজেক্ট, কাস্টম ফন্ট, ব্র্যান্ড কিট আর ডাউনলোড করা মডেল নিজের স্টোরেজে (IndexedDB ও Cache API) আপনার ডিভাইসেই রাখে। থিম, ভাষা আর এডিটর ট্যুর দেখেছেন কিনা, এমন ছোট সেটিংস localStorage-এ থাকে।',
        ],
      },
      {
        id: 'delete',
        title: 'সবকিছু কীভাবে মুছবেন',
        paras: [
          'হোম পেজের ড্যাশবোর্ড থেকে একটি একটি করে প্রজেক্ট মুছুন। ক্যাশ করা মডেল সহ সবকিছু মুছতে ব্রাউজারের সেটিংসে এই ওয়েবসাইটের সাইট ডেটা ক্লিয়ার করুন (Chrome-এ: অ্যাড্রেস বারের তালা আইকন, তারপর Site settings, তারপর Delete data)। ইনস্টল করা অ্যাপ আনইনস্টল করলেও একই কাজ হয়।',
        ],
      },
      {
        id: 'offline',
        title: 'অফলাইনেও চলে',
        paras: [
          'OpenCaptions একটি ইনস্টল করা যায় এমন ওয়েব অ্যাপ। প্রথমবার খোলা আর প্রথম মডেল ডাউনলোডের পর একটি সার্ভিস ওয়ার্কার আপনার ডিভাইস থেকেই অ্যাপ চালায়, তাই ট্রেনে, হস্টেলে বা প্লেনে কোনো কানেকশন ছাড়াই ক্যাপশন আর এক্সপোর্ট করা যায়।',
        ],
      },
      {
        id: 'verify',
        title: 'নিজেই যাচাই করুন',
        paras: [
          'পুরো সোর্স কোড MIT লাইসেন্সে পাবলিক। ব্রাউজারের ডেভেলপার টুলস খুলে Network ট্যাবে গিয়ে একটা ভিডিও এক্সপোর্ট করুন: মডেল ডাউনলোড দেখবেন, কিন্তু কোনো আপলোড নয়। চাইলে স্ট্যাটিক ফাইলগুলো নিজের সার্ভারেও হোস্ট করতে পারেন।',
        ],
        links: [
          { label: 'GitHub-এ সোর্স কোড', href: REPO },
          { label: 'সেলফ-হোস্টিং গাইড (ইংরেজি)', href: `${REPO}/blob/main/docs/SELF_HOSTING.md` },
          { label: 'নিরাপত্তা সমস্যা জানান (ইংরেজি)', href: `${REPO}/blob/main/SECURITY.md` },
        ],
      },
    ],
  },
  hi: {
    kicker: 'प्राइवेसी',
    h1: 'आपका वीडियो कभी आपका डिवाइस नहीं छोड़ता',
    lede: 'OpenCaptions एक स्टैटिक वेबसाइट है जो पूरी तरह आपके ब्राउज़र में चलती है। आपकी मीडिया लेने वाला कोई सर्वर नहीं है, न अकाउंट, न कुकी, न एनालिटिक्स। इस पेज पर साफ़ बताया गया है कि आपकी फ़ाइलों का क्या होता है और ब्राउज़र क्या सहेजता है।',
    sections: [
      {
        id: 'summary',
        title: 'संक्षेप में',
        paras: ['OpenCaptions में आप जो भी खोलते हैं, उसमें से कुछ भी अपलोड नहीं होता। ट्रांसक्रिप्शन, एडिटिंग, रेंडरिंग और एक्सपोर्ट सब आपके ब्राउज़र टैब के अंदर, आपके अपने प्रोसेसर और ग्राफ़िक्स कार्ड पर होता है।'],
        bullets: ['आपके वीडियो, ऑडियो या ट्रांसक्रिप्ट का 0 बाइट कहीं भेजा जाता है', 'न साइन-अप, न लॉगिन, न ईमेल पता', 'न कुकी, न एनालिटिक्स, न ट्रैकिंग पिक्सेल, न विज्ञापन', 'इंस्टॉल करने के बाद ऑफ़लाइन भी चलता है'],
      },
      {
        id: 'downloads',
        title: 'आपका ब्राउज़र क्या डाउनलोड करता है',
        paras: [
          'साइट खोलने पर ऐप ख़ुद (HTML, JavaScript, स्टाइल, फ़ॉन्ट और आइकन) GitHub Pages या जो भी होस्ट इसे सर्व कर रहा है, वहाँ से डाउनलोड होता है। पहली बार कैप्शन बनाने पर ब्राउज़र Hugging Face मॉडल हब से एक Whisper स्पीच मॉडल डाउनलोड करता है; अनुवाद, क्लिप टाइटल, फ़ेस ट्रैकिंग या नॉइज़ रिमूवल जैसे वैकल्पिक AI फ़ीचर पहली बार इस्तेमाल पर अपने मॉडल डाउनलोड करते हैं। ये एकतरफ़ा डाउनलोड हैं: आपकी मीडिया कभी वापस नहीं भेजी जाती।',
          'किसी भी वेब सर्वर की तरह होस्ट हर फ़ाइल का अनुरोध, आपके IP पते के साथ, अपनी प्राइवेसी नीति के तहत देख सकता है। OpenCaptions उसके ऊपर अपनी कोई ट्रैकिंग नहीं जोड़ता।',
        ],
        links: [
          { label: 'GitHub प्राइवेसी स्टेटमेंट (अंग्रेज़ी)', href: 'https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement' },
          { label: 'Hugging Face प्राइवेसी नीति (अंग्रेज़ी)', href: 'https://huggingface.co/privacy' },
        ],
      },
      {
        id: 'storage',
        title: 'आपके डिवाइस पर क्या रखा जाता है',
        paras: [
          'जहाँ छोड़ा था वहीं से शुरू करने के लिए ब्राउज़र आपके हाल के प्रोजेक्ट, कस्टम फ़ॉन्ट, ब्रांड किट और डाउनलोड किए गए मॉडल अपने स्टोरेज (IndexedDB और Cache API) में आपके डिवाइस पर ही रखता है। थीम, भाषा और क्या आपने एडिटर टूर देखा है, जैसी छोटी सेटिंग्स localStorage में रहती हैं।',
        ],
      },
      {
        id: 'delete',
        title: 'सब कुछ कैसे मिटाएँ',
        paras: [
          'होम पेज के डैशबोर्ड से एक-एक प्रोजेक्ट मिटाएँ। कैश किए गए मॉडल समेत सब कुछ हटाने के लिए ब्राउज़र की सेटिंग्स में इस वेबसाइट का साइट डेटा क्लियर करें (Chrome में: एड्रेस बार का ताला आइकन, फिर Site settings, फिर Delete data)। इंस्टॉल किया हुआ ऐप अनइंस्टॉल करने से भी यही होता है।',
        ],
      },
      {
        id: 'offline',
        title: 'ऑफ़लाइन भी चलता है',
        paras: [
          'OpenCaptions एक इंस्टॉल होने वाला वेब ऐप है। पहली बार खोलने और पहले मॉडल डाउनलोड के बाद एक सर्विस वर्कर ऐप को आपके डिवाइस से ही चलाता है, इसलिए ट्रेन, हॉस्टल या हवाई जहाज़ में बिना कनेक्शन के भी कैप्शन और एक्सपोर्ट हो जाता है।',
        ],
      },
      {
        id: 'verify',
        title: 'ख़ुद जाँच लें',
        paras: [
          'पूरा सोर्स कोड MIT लाइसेंस के तहत पब्लिक है। ब्राउज़र के डेवलपर टूल्स खोलकर Network टैब में जाइए और एक वीडियो एक्सपोर्ट कीजिए: आपको मॉडल डाउनलोड दिखेंगे, अपलोड नहीं। आप स्टैटिक फ़ाइलें अपने सर्वर पर भी होस्ट कर सकते हैं।',
        ],
        links: [
          { label: 'GitHub पर सोर्स कोड', href: REPO },
          { label: 'सेल्फ़-होस्टिंग गाइड (अंग्रेज़ी)', href: `${REPO}/blob/main/docs/SELF_HOSTING.md` },
          { label: 'सुरक्षा समस्या बताएँ (अंग्रेज़ी)', href: `${REPO}/blob/main/SECURITY.md` },
        ],
      },
    ],
  },
}

export const ABOUT: Record<SeoLocale, ProsePage> = {
  en: {
    kicker: 'About',
    h1: 'Built in the open, from West Bengal',
    lede: 'OpenCaptions is a free, open-source caption editor made by Aniruddha Adak, a computer-science student and AI agent engineer in West Bengal, India. It exists because putting good captions on a short video should not cost a monthly subscription.',
    sections: [
      {
        id: 'why',
        title: 'Why it exists',
        paras: [
          'The popular caption tools charge roughly $12 to $45 a month (as of Dec 2026), meter you in credits or minutes, and want your footage on their servers. For creators paying in rupees, or students, teachers and small newsrooms, that adds up fast, and uploading client or classroom footage is not always an option.',
          'Modern browsers can now run Whisper speech recognition on the graphics card (WebGPU), decode and encode video (WebCodecs) and run small AI models locally. OpenCaptions puts those pieces together so the whole job happens on your own device.',
        ],
      },
      {
        id: 'free',
        title: 'How it stays free',
        paras: [
          'There are no servers doing the work, so there is nothing to bill for. The site is a set of static files on GitHub Pages. There is no paid tier, no pro plan coming later, no investors and no ads. The MIT licence means that even if the project stopped tomorrow, anyone could keep running it.',
        ],
        bullets: ['No uploads, accounts, analytics or tracking', 'No paywalls, credits or watermarks', 'Interface in English, Bengali and Hindi, with more languages from contributors'],
      },
      {
        id: 'contribute',
        title: 'Get involved',
        paras: [
          'Issues, ideas, translations and pull requests are all welcome. Good first issues are labelled on GitHub, the roadmap shows what is next, and the changelog shows what shipped. If OpenCaptions saved you a subscription, a star on GitHub helps other creators find it.',
        ],
        links: [
          { label: 'Roadmap', to: 'roadmap' },
          { label: 'Changelog', to: 'changelog' },
          { label: 'OpenCaptions on GitHub', href: REPO },
          { label: 'Contributing guide', href: `${REPO}/blob/main/CONTRIBUTING.md` },
          { label: 'Aniruddha Adak on GitHub', href: 'https://github.com/aniruddhaadak80' },
          { label: 'Aniruddha Adak on DEV', href: 'https://dev.to/aniruddhaadak' },
        ],
      },
    ],
  },
  bn: {
    kicker: 'আমাদের কথা',
    h1: 'সবার সামনে তৈরি, পশ্চিমবঙ্গ থেকে',
    lede: 'OpenCaptions একটি ফ্রি, ওপেন-সোর্স ক্যাপশন এডিটর, তৈরি করেছেন অনিরুদ্ধ আদক, পশ্চিমবঙ্গের একজন কম্পিউটার সায়েন্সের ছাত্র ও AI এজেন্ট ইঞ্জিনিয়ার। এটা বানানোর কারণ একটাই: একটা ছোট ভিডিওতে ভালো ক্যাপশন দিতে মাসিক সাবস্ক্রিপশন লাগা উচিত নয়।',
    sections: [
      {
        id: 'why',
        title: 'কেন এটা বানানো',
        paras: [
          'জনপ্রিয় ক্যাপশন টুলগুলো মাসে মোটামুটি $12 থেকে $45 নেয় (ডিসেম্বর ২০২৬ অনুযায়ী), ক্রেডিট বা মিনিট গুনে দেয়, আর আপনার ফুটেজ তাদের সার্ভারে চায়। যাঁরা টাকায় আয় করেন, বা ছাত্রছাত্রী, শিক্ষক আর ছোট নিউজরুমের জন্য এই খরচ দ্রুত বাড়ে, আর ক্লায়েন্ট বা ক্লাসরুমের ফুটেজ আপলোড করা সবসময় সম্ভবও নয়।',
          'আধুনিক ব্রাউজার এখন গ্রাফিক্স কার্ডে Whisper স্পিচ রিকগনিশন চালাতে পারে (WebGPU), ভিডিও ডিকোড ও এনকোড করতে পারে (WebCodecs), আর ছোট AI মডেল লোকালি চালাতে পারে। OpenCaptions এই টুকরোগুলো জুড়ে দেয়, যাতে পুরো কাজটা আপনার নিজের ডিভাইসেই হয়।',
        ],
      },
      {
        id: 'free',
        title: 'কীভাবে ফ্রি থাকে',
        paras: [
          'কাজ করার কোনো সার্ভার নেই, তাই বিল করার কিছুই নেই। সাইটটি GitHub Pages-এ রাখা কিছু স্ট্যাটিক ফাইল মাত্র। কোনো পেইড টিয়ার নেই, পরে কোনো প্রো প্ল্যান আসছে না, কোনো বিনিয়োগকারী বা বিজ্ঞাপন নেই। MIT লাইসেন্সের মানে, প্রজেক্ট কাল থেমে গেলেও যে কেউ এটা চালিয়ে যেতে পারবেন।',
        ],
        bullets: ['আপলোড, অ্যাকাউন্ট, অ্যানালিটিক্স বা ট্র্যাকিং নেই', 'পেওয়াল, ক্রেডিট বা ওয়াটারমার্ক নেই', 'ইংরেজি, বাংলা ও হিন্দিতে ইন্টারফেস, অবদানকারীদের হাতে আরও ভাষা'],
      },
      {
        id: 'contribute',
        title: 'যুক্ত হোন',
        paras: [
          'ইস্যু, আইডিয়া, অনুবাদ আর পুল রিকোয়েস্ট, সবই স্বাগত। GitHub-এ শুরু করার মতো ইস্যুগুলো লেবেল করা আছে, রোডম্যাপে পরের কাজ আর চেঞ্জলগে কী এসেছে তা দেখা যায়। OpenCaptions যদি আপনার একটা সাবস্ক্রিপশন বাঁচিয়ে থাকে, GitHub-এ একটা স্টার অন্য ক্রিয়েটরদের এটা খুঁজে পেতে সাহায্য করে।',
        ],
        links: [
          { label: 'রোডম্যাপ (ইংরেজি)', to: 'roadmap' },
          { label: 'চেঞ্জলগ (ইংরেজি)', to: 'changelog' },
          { label: 'GitHub-এ OpenCaptions', href: REPO },
          { label: 'অবদান রাখার গাইড (ইংরেজি)', href: `${REPO}/blob/main/CONTRIBUTING.md` },
          { label: 'GitHub-এ অনিরুদ্ধ আদক', href: 'https://github.com/aniruddhaadak80' },
          { label: 'DEV-এ অনিরুদ্ধ আদক', href: 'https://dev.to/aniruddhaadak' },
        ],
      },
    ],
  },
  hi: {
    kicker: 'हमारे बारे में',
    h1: 'खुले में बना, पश्चिम बंगाल से',
    lede: 'OpenCaptions एक मुफ़्त, ओपन-सोर्स कैप्शन एडिटर है, जिसे पश्चिम बंगाल के कंप्यूटर साइंस छात्र और AI एजेंट इंजीनियर अनिरुद्ध आदक ने बनाया है। यह इसलिए बना क्योंकि एक छोटे वीडियो पर अच्छे कैप्शन लगाने के लिए मासिक सब्सक्रिप्शन नहीं लगना चाहिए।',
    sections: [
      {
        id: 'why',
        title: 'यह क्यों बना',
        paras: [
          'लोकप्रिय कैप्शन टूल महीने के लगभग $12 से $45 लेते हैं (दिसंबर 2026 के अनुसार), क्रेडिट या मिनट गिनकर देते हैं, और आपकी फ़ुटेज अपने सर्वर पर चाहते हैं। रुपयों में कमाने वाले क्रिएटर, छात्र, शिक्षक और छोटे न्यूज़रूम के लिए यह ख़र्च जल्दी बढ़ता है, और क्लाइंट या क्लासरूम की फ़ुटेज अपलोड करना हमेशा मुमकिन भी नहीं।',
          'आधुनिक ब्राउज़र अब ग्राफ़िक्स कार्ड पर Whisper स्पीच रिकग्निशन चला सकते हैं (WebGPU), वीडियो डिकोड और एनकोड कर सकते हैं (WebCodecs) और छोटे AI मॉडल लोकल चला सकते हैं। OpenCaptions इन्हें जोड़ता है ताकि पूरा काम आपके अपने डिवाइस पर हो।',
        ],
      },
      {
        id: 'free',
        title: 'यह मुफ़्त कैसे रहता है',
        paras: [
          'काम करने वाला कोई सर्वर नहीं है, इसलिए बिल करने को कुछ नहीं। साइट GitHub Pages पर रखी कुछ स्टैटिक फ़ाइलें भर है। कोई पेड टियर नहीं, आगे कोई प्रो प्लान नहीं आ रहा, न निवेशक, न विज्ञापन। MIT लाइसेंस का मतलब है कि प्रोजेक्ट कल रुक भी जाए, तो कोई भी इसे चलाता रह सकता है।',
        ],
        bullets: ['न अपलोड, न अकाउंट, न एनालिटिक्स, न ट्रैकिंग', 'न पेवॉल, न क्रेडिट, न वॉटरमार्क', 'अंग्रेज़ी, बांग्ला और हिंदी में इंटरफ़ेस, योगदानकर्ताओं से और भाषाएँ'],
      },
      {
        id: 'contribute',
        title: 'जुड़िए',
        paras: [
          'इश्यू, आइडिया, अनुवाद और पुल रिक्वेस्ट, सब का स्वागत है। GitHub पर शुरुआत के लिए आसान इश्यू लेबल किए गए हैं, रोडमैप में आगे का काम और चेंजलॉग में जो आ चुका है वह दिखता है। अगर OpenCaptions ने आपका एक सब्सक्रिप्शन बचाया है, तो GitHub पर एक स्टार दूसरे क्रिएटरों को इसे ढूँढने में मदद करता है।',
        ],
        links: [
          { label: 'रोडमैप (अंग्रेज़ी)', to: 'roadmap' },
          { label: 'चेंजलॉग (अंग्रेज़ी)', to: 'changelog' },
          { label: 'GitHub पर OpenCaptions', href: REPO },
          { label: 'योगदान गाइड (अंग्रेज़ी)', href: `${REPO}/blob/main/CONTRIBUTING.md` },
          { label: 'GitHub पर अनिरुद्ध आदक', href: 'https://github.com/aniruddhaadak80' },
          { label: 'DEV पर अनिरुद्ध आदक', href: 'https://dev.to/aniruddhaadak' },
        ],
      },
    ],
  },
}
