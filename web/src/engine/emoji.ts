import { Limits } from './limits.ts'

const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter('it', { granularity: 'grapheme' }) : null

function graphemes(text: string): string[] {
  if (segmenter) return Array.from(segmenter.segment(text), (segment) => segment.segment)
  return Array.from(text)
}

const emojiPattern = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u

/** The emoji code points of a character, without variation selectors (as the official sample app does). */
function canonical(character: string): string {
  let result = ''
  for (const symbol of character) {
    const code = symbol.codePointAt(0)!
    const keep =
      (code >= 0x1f600 && code <= 0x1f64f) ||
      (code >= 0x1f300 && code <= 0x1f5ff) ||
      (code >= 0x1f680 && code <= 0x1f6ff) ||
      (code >= 0x2600 && code <= 0x26ff) ||
      (code >= 0x2700 && code <= 0x27bf) ||
      (code >= 0x1f1e6 && code <= 0x1f1ff) ||
      (code >= 0x1f900 && code <= 0x1f9ff) ||
      code === 0x200d
    if (keep) result += symbol
  }
  return [...result].every((symbol) => symbol === '\u200d') ? '' : result
}

/** Keeps at most three distinct emoji. */
export function canonicalEmojis(raw: string[]): string[] {
  const result: string[] = []
  for (const value of raw) {
    for (const character of graphemes(value)) {
      if (!emojiPattern.test(character)) continue
      const emoji = canonical(character) || character
      if (result.includes(emoji)) continue
      result.push(emoji)
      if (result.length === Limits.maxEmojis) return result
    }
  }
  return result
}

/** Suggestions shown in the emoji picker, grouped by mood. */
export const emojiSuggestions = [
  '😂', '🤣', '😭', '😍', '🥰', '😘', '😎', '🤔', '😮', '😱', '😡', '🙄',
  '😴', '🥳', '😅', '😬', '🤯', '🥲', '👍', '👏', '🙏', '💪', '🔥', '❤️',
  '💔', '✨', '🎉', '🎶', '💀', '👀', '🤝', '👋', '🤡', '🐶', '🍕', '⚽',
]
