import { Limits, StickerError } from './limits.ts'
import { oggOpusDurationMs, readOggOpus } from './ogg.ts'

/** Checks a sticker sound the way WhatsApp does and returns its duration in milliseconds. */
export function validateSound(data: Uint8Array): number {
  const fail = (detail: string) => new StickerError(`Il suono non rispetta i requisiti di WhatsApp (${detail}).`)
  if (data.length === 0) throw fail('file vuoto')
  if (data.length > Limits.maxSoundBytes) {
    throw new StickerError(`Il suono pesa ${Math.round(data.length / 1024)} KB, oltre il limite di 256 KB di WhatsApp.`)
  }
  const signature = (offset: number, text: string) =>
    data.length >= offset + text.length && [...text].every((char, i) => data[offset + i] === char.charCodeAt(0))
  if (!signature(0, 'OggS') || !signature(28, 'OpusHead')) throw fail('non è Ogg Opus')
  const parsed = readOggOpus(data)
  if (!parsed.pages.every((page) => page.checksumValid)) throw fail('checksum Ogg')
  const durationMs = oggOpusDurationMs(data)
  if (durationMs === null || durationMs <= 0) throw fail('durata non leggibile')
  if (durationMs > Limits.maxSoundDurationMs) {
    throw new StickerError(`Il suono dura ${(durationMs / 1000).toFixed(1).replace('.', ',')} secondi: WhatsApp accetta al massimo 10 secondi.`)
  }
  return durationMs
}
