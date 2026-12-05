/**
 * Animated emoji bundled with the app: a hand-picked subset of Google's Noto Emoji Animation
 * (CC BY 4.0, https://googlefonts.github.io/noto-emoji-animation/). The Lottie files live in
 * public/stickers/noto/<code>.json, unmodified, and are only fetched when a sticker uses one.
 * See public/stickers/noto/LICENSE.md and THIRD_PARTY.md.
 */

export interface AnimatedEmoji {
  /** The emoji character (also the static fallback). */
  emoji: string
  /** Noto file name: lowercase code points joined by "_". */
  code: string
  /** English name for search and screen readers. */
  name: string
}

export const NOTO_ANIMATED: readonly AnimatedEmoji[] = [
  { emoji: '🔥', code: '1f525', name: 'fire' },
  { emoji: '🚀', code: '1f680', name: 'rocket' },
  { emoji: '🤯', code: '1f92f', name: 'mind blown' },
  { emoji: '😂', code: '1f602', name: 'tears of joy' },
  { emoji: '❤️', code: '2764_fe0f', name: 'red heart' },
  { emoji: '✅', code: '2705', name: 'check mark' },
  { emoji: '❌', code: '274c', name: 'cross mark' },
  { emoji: '💡', code: '1f4a1', name: 'light bulb' },
  { emoji: '👀', code: '1f440', name: 'eyes' },
  { emoji: '🎯', code: '1f3af', name: 'bullseye' },
  { emoji: '💯', code: '1f4af', name: 'hundred points' },
  { emoji: '⚡', code: '26a1', name: 'high voltage' },
  { emoji: '🏆', code: '1f3c6', name: 'trophy' },
  { emoji: '🤔', code: '1f914', name: 'thinking face' },
  { emoji: '✨', code: '2728', name: 'sparkles' },
  { emoji: '📈', code: '1f4c8', name: 'chart increasing' },
  { emoji: '🙌', code: '1f64c', name: 'raising hands' },
  { emoji: '😎', code: '1f60e', name: 'smiling face with sunglasses' },
  { emoji: '🎉', code: '1f389', name: 'party popper' },
  { emoji: '😱', code: '1f631', name: 'face screaming in fear' },
  { emoji: '👍', code: '1f44d', name: 'thumbs up' },
  { emoji: '👏', code: '1f44f', name: 'clapping hands' },
  { emoji: '🤩', code: '1f929', name: 'star-struck' },
  { emoji: '😭', code: '1f62d', name: 'loudly crying face' },
  { emoji: '😍', code: '1f60d', name: 'heart eyes' },
  { emoji: '🙏', code: '1f64f', name: 'folded hands' },
  { emoji: '⭐', code: '2b50', name: 'star' },
  { emoji: '🤑', code: '1f911', name: 'money-mouth face' },
  { emoji: '😴', code: '1f634', name: 'sleeping face' },
  { emoji: '💪', code: '1f4aa', name: 'flexed biceps' },
  { emoji: '🚨', code: '1f6a8', name: 'police light' },
  { emoji: '💸', code: '1f4b8', name: 'money with wings' },
  { emoji: '🧠', code: '1f9e0', name: 'brain' },
  { emoji: '🤖', code: '1f916', name: 'robot' },
  { emoji: '☕', code: '2615', name: 'hot beverage' },
  { emoji: '🎁', code: '1f381', name: 'wrapped gift' },
  { emoji: '👉', code: '1f449', name: 'pointing right' },
  { emoji: '👇', code: '1f447', name: 'pointing down' },
  { emoji: '💥', code: '1f4a5', name: 'collision' },
]

/** Emoji without variation selectors, so "❤" and "❤️" find the same entry. */
function bare(e: string): string {
  return e.replace(/\uFE0F/g, '')
}

const BY_EMOJI = new Map(NOTO_ANIMATED.map((a) => [bare(a.emoji), a]))
const BY_CODE = new Map(NOTO_ANIMATED.map((a) => [a.code, a]))

/** The bundled animation for an emoji, if there is one. */
export function animatedFor(emoji: string): AnimatedEmoji | null {
  return BY_EMOJI.get(bare(emoji)) ?? null
}

export function animatedByCode(code: string): AnimatedEmoji | null {
  return BY_CODE.get(code) ?? null
}

/** Source key of a bundled animation (`noto:<code>`). */
export function notoKey(code: string): string {
  return `noto:${code}`
}

/** Source key of an imported Lottie file (`lottie:<id>`). */
export function customKey(id: string): string {
  return `lottie:${id}`
}

export type LottieKeyKind = { kind: 'noto'; code: string } | { kind: 'custom'; id: string }

/** Parse a sticker's `lottie` key. Unknown Noto codes and malformed keys are rejected. */
export function parseLottieKey(key: string): LottieKeyKind | null {
  if (key.startsWith('noto:')) {
    const code = key.slice(5)
    return BY_CODE.has(code) ? { kind: 'noto', code } : null
  }
  if (key.startsWith('lottie:')) {
    const id = key.slice(7)
    return /^[A-Za-z0-9_-]{1,64}$/.test(id) ? { kind: 'custom', id } : null
  }
  return null
}

/** URL of a bundled animation, relative to the app's base path. */
export function notoUrl(code: string, base: string): string {
  return `${base.endsWith('/') ? base : `${base}/`}stickers/noto/${code}.json`
}
