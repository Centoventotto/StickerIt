import { strToU8, zipSync } from 'fflate'

import { Limits, StickerError } from './limits.ts'

/**
 * The `.stickerit` file shared by the iPhone app, the Windows program and the site: a JSON
 * document with the WhatsApp-ready WebP and Opus files in base64.
 */
export const packFormatName = 'stickerit.pack'
export const packFileExtension = 'stickerit'
export const packFormatVersion = 1
export const packMimeType = 'application/vnd.stickerit+json'

export interface PackFileSticker {
  image: Uint8Array
  sound: Uint8Array | null
  emojis: string[]
  accessibilityText: string | null
  title: string | null
}

export interface PackFile {
  name: string
  publisher: string
  tray: Uint8Array | null
  stickers: PackFileSticker[]
}

export function toBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

export function fromBase64(text: string): Uint8Array {
  const binary = atob(text.replace(/\s+/g, ''))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/** Base64 read from a pack file: null when it is not valid, so one broken entry does not stop the import. */
function packBase64(text: string | null): Uint8Array | null {
  if (!text) return null
  try {
    return fromBase64(text)
  } catch {
    return null
  }
}

/** Same key order as the iPhone app (sorted keys). */
export function encodePackFile(pack: PackFile): Blob {
  const stickers = pack.stickers.map((sticker) => {
    const entry: Record<string, unknown> = {}
    if (sticker.accessibilityText) entry.accessibility_text = sticker.accessibilityText
    if (sticker.emojis.length) entry.emojis = sticker.emojis
    entry.image = toBase64(sticker.image)
    if (sticker.sound) entry.sound = toBase64(sticker.sound)
    if (sticker.title) entry.title = sticker.title
    return entry
  })
  const document: Record<string, unknown> = {
    format: packFormatName,
    name: pack.name,
    publisher: pack.publisher,
    stickers,
  }
  if (pack.tray) document.tray = toBase64(pack.tray)
  document.version = packFormatVersion
  return new Blob([JSON.stringify(document)], { type: packMimeType })
}

export function decodePackFile(text: string): PackFile {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new StickerError('Il file non è un pacchetto StickerIt.')
  }
  const document = raw as Record<string, unknown>
  if (!document || typeof document !== 'object' || document.format !== packFormatName) {
    throw new StickerError('Il file non è un pacchetto StickerIt.')
  }
  if (typeof document.version !== 'number' || document.version > packFormatVersion) {
    throw new StickerError('Il pacchetto è stato creato con una versione più recente di StickerIt. Aggiorna il programma.')
  }
  const list = Array.isArray(document.stickers) ? document.stickers : []
  if (list.length === 0) throw new StickerError('Il pacchetto non contiene sticker.')
  const text64 = (value: unknown) => (typeof value === 'string' && value.length > 0 ? value : null)
  const shortText = (value: unknown) => (typeof value === 'string' ? value.slice(0, Limits.maxTextLength) : null)
  const stickers: PackFileSticker[] = []
  // Only what a pack can hold is decoded: a file is data from anywhere.
  for (const item of list) {
    if (stickers.length >= Limits.maxStickersPerPack) break
    const entry = (item ?? {}) as Record<string, unknown>
    const image = packBase64(text64(entry.image))
    if (!image) continue
    const soundText = text64(entry.sound)
    const sound = packBase64(soundText)
    // A sound that cannot be read would leave a silent sticker: the sticker is skipped instead.
    if (soundText && !sound) continue
    stickers.push({
      image,
      sound,
      emojis: Array.isArray(entry.emojis)
        ? entry.emojis.filter((value): value is string => typeof value === 'string' && value.length <= 16).slice(0, Limits.maxEmojis)
        : [],
      accessibilityText: shortText(entry.accessibility_text),
      title: shortText(entry.title),
    })
  }
  if (stickers.length === 0) throw new StickerError('Il pacchetto non contiene sticker.')
  return {
    name: typeof document.name === 'string' && document.name.trim() ? document.name.trim().slice(0, Limits.maxTextLength) : 'Pacchetto importato',
    publisher: typeof document.publisher === 'string' ? document.publisher.slice(0, Limits.maxTextLength) : '',
    tray: packBase64(text64(document.tray)),
    stickers,
  }
}

/** A file name without characters Windows, macOS or phones refuse. */
export function safeFileName(name: string, fallback = 'StickerIt'): string {
  const cleaned = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '')
  return (cleaned || fallback).slice(0, 80)
}

export interface ZipSticker {
  image: Uint8Array
  sound: Uint8Array | null
  emojis: string[]
}

/** The pack as plain files, for other sticker apps: 01.webp, 01.opus, ..., tray.png and contents.json. */
export function packZip(name: string, publisher: string, tray: Uint8Array | null, stickers: ZipSticker[]): Blob {
  const folder = safeFileName(name)
  const files: Record<string, Uint8Array> = {}
  const contents = stickers.map((sticker, index) => {
    const base = String(index + 1).padStart(2, '0')
    files[`${folder}/${base}.webp`] = sticker.image
    if (sticker.sound) files[`${folder}/${base}.opus`] = sticker.sound
    return { image_file: `${base}.webp`, sound_file: sticker.sound ? `${base}.opus` : undefined, emojis: sticker.emojis }
  })
  if (tray) files[`${folder}/tray.png`] = tray
  const manifest = {
    name,
    publisher,
    tray_image_file: tray ? 'tray.png' : undefined,
    animated_sticker_pack: true,
    stickers: contents,
  }
  files[`${folder}/contents.json`] = strToU8(JSON.stringify(manifest, null, 2))
  const zipped = zipSync(files, { level: 0 })
  return new Blob([zipped as BlobPart], { type: 'application/zip' })
}
