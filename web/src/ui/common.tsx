import { useEffect, useRef, useState } from 'react'

import { canonicalEmojis, emojiSuggestions } from '../engine/emoji.ts'
import { Limits } from '../engine/limits.ts'
import { library } from '../store/library.ts'
import { Icon } from './controls.tsx'

/** Object URL of a stored sticker image (animated WebP) or thumbnail. */
export function useStickerURL(stickerId: string | null | undefined, kind: 'image' | 'thumb' = 'image'): string | null {
  const [url, setURL] = useState<string | null>(() => (stickerId ? library.cachedURL(stickerId, kind) : null))
  useEffect(() => {
    if (!stickerId) {
      setURL(null)
      return
    }
    let alive = true
    const cached = library.cachedURL(stickerId, kind)
    if (cached) setURL(cached)
    else
      void library.url(stickerId, kind).then((value) => {
        if (alive) setURL(value)
      })
    return () => {
      alive = false
    }
  }, [stickerId, kind])
  return url
}

/** Up to three emoji for WhatsApp's sticker search: picked from suggestions or typed. */
export function EmojiPicker({ value, onChange }: { value: string[]; onChange: (value: string[]) => void }) {
  const [typed, setTyped] = useState('')
  const input = useRef<HTMLInputElement>(null)

  const toggle = (emoji: string) => {
    const canonical = canonicalEmojis([emoji])[0] ?? emoji
    if (value.includes(canonical)) onChange(value.filter((item) => item !== canonical))
    else if (value.length < Limits.maxEmojis) onChange([...value, canonical])
    else onChange([...value.slice(1), canonical])
  }

  return (
    <div className="field">
      <span className="field-label">Emoji ({value.length} di {Limits.maxEmojis})</span>
      <div className="emoji-slots">
        {Array.from({ length: Limits.maxEmojis }, (_, index) =>
          value[index] ? (
            <button key={index} type="button" className="emoji-slot" title="Rimuovi" onClick={() => onChange(value.filter((_, i) => i !== index))}>
              {value[index]}
            </button>
          ) : (
            <button key={index} type="button" className="emoji-slot empty-slot" title="Scrivi un'emoji" onClick={() => input.current?.focus()}>
              <Icon name="plus" />
            </button>
          ),
        )}
        <input
          ref={input}
          className="input"
          style={{ flex: 1, minWidth: 0 }}
          placeholder="Scrivi o incolla emoji"
          aria-label="Scrivi o incolla emoji"
          value={typed}
          onChange={(event) => {
            const found = canonicalEmojis([event.target.value])
            if (found.length > 0) {
              onChange(canonicalEmojis([...value, ...found]).slice(-Limits.maxEmojis))
              setTyped('')
            } else {
              setTyped(event.target.value)
            }
          }}
        />
      </div>
      <div className="emoji-grid">
        {emojiSuggestions.map((emoji) => {
          const canonical = canonicalEmojis([emoji])[0] ?? emoji
          return (
            <button key={emoji} type="button" aria-pressed={value.includes(canonical)} onClick={() => toggle(emoji)} title={emoji}>
              {emoji}
            </button>
          )
        })}
      </div>
      <span className="field-hint">WhatsApp usa le emoji per suggerire lo sticker mentre scrivi.</span>
    </div>
  )
}
