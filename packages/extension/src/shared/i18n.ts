/**
 * Extension strings in English, Bengali and Hindi. The build turns these into Chrome's
 * _locales/<lang>/messages.json (with $1..$9 placeholders), so chrome.i18n picks the browser's
 * UI language and the Web Store listing is localised too.
 */
export const EN = {
  extName: 'OpenCaptions: caption any video',
  extDescription: 'Free, private live captions for any video in a tab, made on your device with Whisper. Optional translation and SRT export.',
  actionTitle: 'OpenCaptions live captions',
  popupHeading: 'Live captions for this tab',
  start: 'Start captions',
  stop: 'Stop captions',
  language: 'Spoken language',
  autoDetect: 'Auto-detect',
  model: 'Accuracy',
  modelTiny: 'Fast (about 41 MB, one-time)',
  modelBase: 'Better (about 77 MB, one-time)',
  style: 'Caption style',
  size: 'Size',
  sizeSmall: 'Small',
  sizeMedium: 'Medium',
  sizeLarge: 'Large',
  position: 'Position',
  positionTop: 'Top',
  positionMiddle: 'Middle',
  positionBottom: 'Bottom',
  translate: 'Translation line',
  translateOff: 'Off',
  translateHint: 'Uses Chrome’s built-in on-device translator (desktop Chrome 138+). Pick the spoken language for the best results.',
  translateUnavailable: 'This browser has no on-device translator for that language pair.',
  translateDownloading: 'Downloading the translation model: $1%',
  exportSrt: 'Download SRT',
  exportTranslatedSrt: 'Download translated SRT',
  wordsCaptured: '$1 words captured',
  statusIdle: 'Captions are off.',
  statusStarting: 'Starting…',
  statusLoading: 'Downloading the speech model: $1%',
  statusListening: 'Listening ($1, $2)',
  statusUnsupportedPage: 'Captions cannot run on this page. Open a normal web page with a video.',
  errCapture: 'Could not capture this tab’s audio. Click the toolbar button on the tab and try again.',
  errInject: 'Captions cannot be shown on this page (browser pages and the Web Store are protected).',
  errModel: 'The speech model could not be loaded. Check your connection for the one-time download.',
  errGeneric: 'Something went wrong.',
  overlayLoading: 'OpenCaptions: downloading the speech model ($1%)…',
  overlayListening: 'OpenCaptions is listening…',
  privacyTitle: 'Private by design',
  privacyBody:
    'Audio from this tab is transcribed on your device and never leaves it. Nothing is uploaded and no video is downloaded from the site. The only download is the open speech model, once, from Hugging Face.',
  openEditor: 'Open the OpenCaptions editor',
} as const

export type MessageKey = keyof typeof EN

export const BN: Record<MessageKey, string> = {
  extName: 'OpenCaptions: যেকোনো ভিডিওতে ক্যাপশন',
  extDescription: 'ট্যাবের যেকোনো ভিডিওর জন্য বিনামূল্যে, ব্যক্তিগত লাইভ ক্যাপশন, Whisper দিয়ে আপনার ডিভাইসেই তৈরি। ঐচ্ছিক অনুবাদ ও SRT এক্সপোর্ট।',
  actionTitle: 'OpenCaptions লাইভ ক্যাপশন',
  popupHeading: 'এই ট্যাবের লাইভ ক্যাপশন',
  start: 'ক্যাপশন শুরু করুন',
  stop: 'ক্যাপশন বন্ধ করুন',
  language: 'কথ্য ভাষা',
  autoDetect: 'স্বয়ংক্রিয় শনাক্তকরণ',
  model: 'নির্ভুলতা',
  modelTiny: 'দ্রুত (প্রায় ৪১ MB, একবারই)',
  modelBase: 'আরও ভালো (প্রায় ৭৭ MB, একবারই)',
  style: 'ক্যাপশনের স্টাইল',
  size: 'আকার',
  sizeSmall: 'ছোট',
  sizeMedium: 'মাঝারি',
  sizeLarge: 'বড়',
  position: 'অবস্থান',
  positionTop: 'উপরে',
  positionMiddle: 'মাঝখানে',
  positionBottom: 'নিচে',
  translate: 'অনুবাদের লাইন',
  translateOff: 'বন্ধ',
  translateHint: 'Chrome-এর বিল্ট-ইন অন-ডিভাইস অনুবাদক ব্যবহার করে (ডেস্কটপ Chrome 138+)। সেরা ফলের জন্য কথ্য ভাষা বেছে নিন।',
  translateUnavailable: 'এই ভাষা জোড়ার জন্য এই ব্রাউজারে অন-ডিভাইস অনুবাদক নেই।',
  translateDownloading: 'অনুবাদ মডেল ডাউনলোড হচ্ছে: $1%',
  exportSrt: 'SRT ডাউনলোড করুন',
  exportTranslatedSrt: 'অনূদিত SRT ডাউনলোড করুন',
  wordsCaptured: '$1টি শব্দ ধরা হয়েছে',
  statusIdle: 'ক্যাপশন বন্ধ আছে।',
  statusStarting: 'শুরু হচ্ছে…',
  statusLoading: 'স্পিচ মডেল ডাউনলোড হচ্ছে: $1%',
  statusListening: 'শুনছে ($1, $2)',
  statusUnsupportedPage: 'এই পেজে ক্যাপশন চলবে না। ভিডিওসহ একটি সাধারণ ওয়েব পেজ খুলুন।',
  errCapture: 'এই ট্যাবের অডিও ধরা গেল না। ট্যাবে টুলবারের বোতামে ক্লিক করে আবার চেষ্টা করুন।',
  errInject: 'এই পেজে ক্যাপশন দেখানো যাবে না (ব্রাউজারের পেজ ও ওয়েব স্টোর সুরক্ষিত)।',
  errModel: 'স্পিচ মডেল লোড করা গেল না। একবারের ডাউনলোডের জন্য ইন্টারনেট সংযোগ দেখুন।',
  errGeneric: 'কিছু একটা ভুল হয়েছে।',
  overlayLoading: 'OpenCaptions: স্পিচ মডেল ডাউনলোড হচ্ছে ($1%)…',
  overlayListening: 'OpenCaptions শুনছে…',
  privacyTitle: 'গোপনীয়তা আগে',
  privacyBody:
    'এই ট্যাবের অডিও আপনার ডিভাইসেই লেখায় রূপান্তরিত হয়, বাইরে কোথাও যায় না। কিছুই আপলোড হয় না, সাইট থেকে কোনো ভিডিও ডাউনলোড হয় না। একমাত্র ডাউনলোড হলো ওপেন স্পিচ মডেল, একবারই, Hugging Face থেকে।',
  openEditor: 'OpenCaptions এডিটর খুলুন',
}

export const HI: Record<MessageKey, string> = {
  extName: 'OpenCaptions: किसी भी वीडियो पर कैप्शन',
  extDescription: 'टैब के किसी भी वीडियो के लिए मुफ़्त, निजी लाइव कैप्शन, Whisper से आपके डिवाइस पर ही बने। वैकल्पिक अनुवाद और SRT एक्सपोर्ट।',
  actionTitle: 'OpenCaptions लाइव कैप्शन',
  popupHeading: 'इस टैब के लाइव कैप्शन',
  start: 'कैप्शन शुरू करें',
  stop: 'कैप्शन बंद करें',
  language: 'बोली जाने वाली भाषा',
  autoDetect: 'अपने आप पहचानें',
  model: 'सटीकता',
  modelTiny: 'तेज़ (लगभग 41 MB, एक बार)',
  modelBase: 'बेहतर (लगभग 77 MB, एक बार)',
  style: 'कैप्शन स्टाइल',
  size: 'आकार',
  sizeSmall: 'छोटा',
  sizeMedium: 'मध्यम',
  sizeLarge: 'बड़ा',
  position: 'स्थान',
  positionTop: 'ऊपर',
  positionMiddle: 'बीच में',
  positionBottom: 'नीचे',
  translate: 'अनुवाद की पंक्ति',
  translateOff: 'बंद',
  translateHint: 'Chrome का बिल्ट-इन ऑन-डिवाइस अनुवादक इस्तेमाल करता है (डेस्कटॉप Chrome 138+)। बेहतर नतीजों के लिए बोली जाने वाली भाषा चुनें।',
  translateUnavailable: 'इस भाषा जोड़ी के लिए इस ब्राउज़र में ऑन-डिवाइस अनुवादक नहीं है।',
  translateDownloading: 'अनुवाद मॉडल डाउनलोड हो रहा है: $1%',
  exportSrt: 'SRT डाउनलोड करें',
  exportTranslatedSrt: 'अनूदित SRT डाउनलोड करें',
  wordsCaptured: '$1 शब्द कैप्चर हुए',
  statusIdle: 'कैप्शन बंद हैं।',
  statusStarting: 'शुरू हो रहा है…',
  statusLoading: 'स्पीच मॉडल डाउनलोड हो रहा है: $1%',
  statusListening: 'सुन रहा है ($1, $2)',
  statusUnsupportedPage: 'इस पेज पर कैप्शन नहीं चल सकते। वीडियो वाला कोई सामान्य वेब पेज खोलें।',
  errCapture: 'इस टैब का ऑडियो कैप्चर नहीं हो सका। टैब पर टूलबार बटन दबाकर फिर कोशिश करें।',
  errInject: 'इस पेज पर कैप्शन नहीं दिखाए जा सकते (ब्राउज़र पेज और वेब स्टोर सुरक्षित हैं)।',
  errModel: 'स्पीच मॉडल लोड नहीं हो सका। एक बार के डाउनलोड के लिए इंटरनेट कनेक्शन जाँचें।',
  errGeneric: 'कुछ गड़बड़ हो गई।',
  overlayLoading: 'OpenCaptions: स्पीच मॉडल डाउनलोड हो रहा है ($1%)…',
  overlayListening: 'OpenCaptions सुन रहा है…',
  privacyTitle: 'निजता पहले',
  privacyBody:
    'इस टैब का ऑडियो आपके डिवाइस पर ही लिखा जाता है और कहीं बाहर नहीं जाता। कुछ भी अपलोड नहीं होता और साइट से कोई वीडियो डाउनलोड नहीं होता। सिर्फ़ ओपन स्पीच मॉडल एक बार Hugging Face से डाउनलोड होता है।',
  openEditor: 'OpenCaptions एडिटर खोलें',
}

export const LOCALES = { en: EN, bn: BN, hi: HI } as const

interface ChromeMessage {
  message: string
  description?: string
  placeholders?: Record<string, { content: string }>
}

/** Chrome's messages.json shape: $1..$9 become named placeholders ($P1$ ...). */
export function toChromeMessages(dict: Record<string, string>): Record<string, ChromeMessage> {
  const out: Record<string, ChromeMessage> = {}
  for (const [key, text] of Object.entries(dict)) {
    const nums = [...new Set([...text.matchAll(/\$(\d)/g)].map((m) => m[1]))]
    const message = text.replace(/\$(\d)/g, '$P$1$')
    out[key] = nums.length ? { message, placeholders: Object.fromEntries(nums.map((n) => [`p${n}`, { content: `$${n}` }])) } : { message }
  }
  return out
}
