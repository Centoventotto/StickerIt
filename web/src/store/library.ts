import { createStore, del, delMany, get, set, setMany } from 'idb-keyval'

import type { ComposedSticker } from '../engine/composer.ts'
import { canonicalEmojis } from '../engine/emoji.ts'
import { Limits, StickerError } from '../engine/limits.ts'
import { decodePackFile, encodePackFile, packZip } from '../engine/pack.ts'
import { pngFromCanvas } from '../engine/render.ts'
import { validateSound } from '../engine/sound.ts'
import { decodeAnimation } from '../engine/video-export.ts'
import { validateAnimatedSticker } from '../engine/webp.ts'
import { host, type WhatsAppPackUpload } from '../platform/host.ts'

const maxPackFileBytes = 64 * 1024 * 1024

export interface StoredSticker {
  id: string
  createdAt: number
  emojis: string[]
  durationMs: number
  frameCount: number
  imageBytes: number
  soundBytes: number
  title: string | null
}

export interface StoredPack {
  id: string
  name: string
  publisher: string
  trayStickerId: string | null
  stickers: StoredSticker[]
  createdAt: number
  updatedAt: number
}

interface LibraryDocument {
  version: 1
  packs: StoredPack[]
}

export interface LibrarySnapshot {
  status: 'loading' | 'ready' | 'error'
  packs: StoredPack[]
  error: string | null
}

export interface StickerFiles {
  image: Uint8Array
  sound: Uint8Array | null
}

export interface ImportResult {
  packId: string
  imported: number
  skipped: number
}

const database = createStore('stickerit', 'library')
const documentKey = 'library'
const fileKey = (stickerId: string, kind: 'image' | 'sound' | 'thumb') => `file:${stickerId}:${kind}`

const newID = () =>
  typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`

export function packIsReady(pack: StoredPack): boolean {
  return pack.stickers.length >= Limits.minStickersPerPack && pack.stickers.length <= Limits.maxStickersPerPack
}

export function packSoundCount(pack: StoredPack): number {
  return pack.stickers.filter((sticker) => sticker.soundBytes > 0).length
}

/** The stickers library, saved in the browser (IndexedDB). */
export class LibraryStore {
  private snapshot: LibrarySnapshot = { status: 'loading', packs: [], error: null }
  private readonly listeners = new Set<() => void>()
  private readonly urls = new Map<string, string>()
  private saving: Promise<void> = Promise.resolve()

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = () => this.snapshot

  private emit() {
    for (const listener of this.listeners) listener()
  }

  get packs() {
    return this.snapshot.packs
  }

  pack(id: string | null | undefined): StoredPack | undefined {
    return id ? this.snapshot.packs.find((pack) => pack.id === id) : undefined
  }

  async load() {
    try {
      const document = await get<LibraryDocument>(documentKey, database)
      this.snapshot = { status: 'ready', packs: document?.packs ?? [], error: null }
    } catch (error) {
      this.snapshot = {
        status: 'error',
        packs: [],
        error: 'Il browser non permette di salvare dati (forse sei in navigazione privata). Gli sticker non verranno conservati.',
      }
      console.error(error)
    }
    this.emit()
  }

  private commit(packs: StoredPack[]) {
    this.snapshot = { ...this.snapshot, packs }
    this.emit()
    const document: LibraryDocument = { version: 1, packs }
    this.saving = this.saving.then(() => set(documentKey, document, database)).catch((error) => console.error(error))
  }

  private updatePack(id: string, change: (pack: StoredPack) => StoredPack) {
    this.commit(this.snapshot.packs.map((pack) => (pack.id === id ? { ...change(pack), updatedAt: Date.now() } : pack)))
  }

  createPack(name: string, publisher: string): StoredPack {
    const pack: StoredPack = {
      id: newID(),
      name: name.trim().slice(0, Limits.maxTextLength) || 'Nuovo pacchetto',
      publisher: publisher.trim().slice(0, Limits.maxTextLength),
      trayStickerId: null,
      stickers: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }
    this.commit([pack, ...this.snapshot.packs])
    void navigator.storage?.persist?.().catch(() => undefined)
    return pack
  }

  renamePack(id: string, name: string, publisher: string) {
    this.updatePack(id, (pack) => ({
      ...pack,
      name: name.trim().slice(0, Limits.maxTextLength) || pack.name,
      publisher: publisher.trim().slice(0, Limits.maxTextLength),
    }))
  }

  async deletePack(id: string) {
    const pack = this.pack(id)
    if (!pack) return
    this.commit(this.snapshot.packs.filter((item) => item.id !== id))
    await this.deleteFiles(pack.stickers.map((sticker) => sticker.id))
    // The Android app keeps a copy of the files it handed to WhatsApp.
    if (host.canAddToWhatsApp) await host.removeFromWhatsApp(id).catch(() => undefined)
  }

  private async deleteFiles(ids: string[]) {
    const keys = ids.flatMap((id) => [fileKey(id, 'image'), fileKey(id, 'sound'), fileKey(id, 'thumb')])
    for (const id of ids) this.forgetURLs(id)
    await delMany(keys, database).catch((error) => console.error(error))
  }

  async addSticker(packId: string, composed: ComposedSticker, emojis: string[], title: string | null): Promise<StoredSticker> {
    const pack = this.pack(packId)
    if (!pack) throw new StickerError('Il pacchetto non esiste più.')
    if (pack.stickers.length >= Limits.maxStickersPerPack) {
      throw new StickerError('Il pacchetto ha già 30 sticker, il massimo di WhatsApp. Scegli o crea un altro pacchetto.')
    }
    const sticker: StoredSticker = {
      id: newID(),
      createdAt: Date.now(),
      emojis: canonicalEmojis(emojis),
      durationMs: composed.durationMs,
      frameCount: composed.frameCount,
      imageBytes: composed.webp.length,
      soundBytes: composed.sound?.length ?? 0,
      title: title?.trim().slice(0, Limits.maxTextLength) || null,
    }
    const entries: [IDBValidKey, unknown][] = [
      [fileKey(sticker.id, 'image'), composed.webp],
      [fileKey(sticker.id, 'thumb'), composed.thumbnail],
    ]
    if (composed.sound) entries.push([fileKey(sticker.id, 'sound'), composed.sound])
    await setMany(entries, database)
    this.updatePack(packId, (current) => ({
      ...current,
      stickers: [...current.stickers, sticker],
      trayStickerId: current.trayStickerId ?? sticker.id,
    }))
    return sticker
  }

  async deleteSticker(packId: string, stickerId: string) {
    this.updatePack(packId, (pack) => {
      const stickers = pack.stickers.filter((sticker) => sticker.id !== stickerId)
      return { ...pack, stickers, trayStickerId: pack.trayStickerId === stickerId ? (stickers[0]?.id ?? null) : pack.trayStickerId }
    })
    await this.deleteFiles([stickerId])
  }

  moveSticker(stickerId: string, fromPackId: string, toPackId: string) {
    const from = this.pack(fromPackId)
    const to = this.pack(toPackId)
    const sticker = from?.stickers.find((item) => item.id === stickerId)
    if (!from || !to || !sticker || from.id === to.id) return
    if (to.stickers.length >= Limits.maxStickersPerPack) throw new StickerError('Il pacchetto di destinazione è pieno (30 sticker).')
    const now = Date.now()
    this.commit(
      this.snapshot.packs.map((pack) => {
        if (pack.id === from.id) {
          const stickers = pack.stickers.filter((item) => item.id !== stickerId)
          return { ...pack, stickers, trayStickerId: pack.trayStickerId === stickerId ? (stickers[0]?.id ?? null) : pack.trayStickerId, updatedAt: now }
        }
        if (pack.id === to.id) {
          return { ...pack, stickers: [...pack.stickers, sticker], trayStickerId: pack.trayStickerId ?? sticker.id, updatedAt: now }
        }
        return pack
      }),
    )
  }

  reorderSticker(packId: string, stickerId: string, toIndex: number) {
    this.updatePack(packId, (pack) => {
      const stickers = pack.stickers.slice()
      const from = stickers.findIndex((sticker) => sticker.id === stickerId)
      if (from < 0) return pack
      const [moved] = stickers.splice(from, 1)
      stickers.splice(Math.max(0, Math.min(stickers.length, toIndex)), 0, moved)
      return { ...pack, stickers }
    })
  }

  setEmojis(packId: string, stickerId: string, emojis: string[]) {
    const value = canonicalEmojis(emojis)
    this.updatePack(packId, (pack) => ({
      ...pack,
      stickers: pack.stickers.map((sticker) => (sticker.id === stickerId ? { ...sticker, emojis: value } : sticker)),
    }))
  }

  setTray(packId: string, stickerId: string) {
    this.updatePack(packId, (pack) => ({ ...pack, trayStickerId: stickerId }))
  }

  async files(stickerId: string): Promise<StickerFiles> {
    const [image, sound] = await Promise.all([
      get<Uint8Array>(fileKey(stickerId, 'image'), database),
      get<Uint8Array>(fileKey(stickerId, 'sound'), database),
    ])
    if (!image) throw new StickerError('I file dello sticker non si trovano più. Eliminalo e crealo di nuovo.')
    return { image, sound: sound ?? null }
  }

  /** An object URL for the animated WebP or the PNG thumbnail, kept while the page is open. */
  async url(stickerId: string, kind: 'image' | 'thumb'): Promise<string | null> {
    const key = fileKey(stickerId, kind)
    const cached = this.urls.get(key)
    if (cached) return cached
    const value = await get<Uint8Array | Blob>(key, database)
    if (!value) return null
    const blob = value instanceof Blob ? value : new Blob([value as BlobPart], { type: 'image/webp' })
    const url = URL.createObjectURL(blob)
    this.urls.set(key, url)
    return url
  }

  cachedURL(stickerId: string, kind: 'image' | 'thumb'): string | null {
    return this.urls.get(fileKey(stickerId, kind)) ?? null
  }

  private forgetURLs(stickerId: string) {
    for (const kind of ['image', 'thumb'] as const) {
      const key = fileKey(stickerId, kind)
      const url = this.urls.get(key)
      if (url) URL.revokeObjectURL(url)
      this.urls.delete(key)
    }
  }

  private async trayPNG(pack: StoredPack): Promise<Uint8Array | null> {
    const id = pack.trayStickerId ?? pack.stickers[0]?.id
    if (!id) return null
    const thumb = await get<Blob>(fileKey(id, 'thumb'), database)
    if (!thumb) return null
    const bitmap = await createImageBitmap(thumb)
    const png = await pngFromCanvas(bitmap, Limits.trayIconSize)
    bitmap.close()
    return new Uint8Array(await png.arrayBuffer())
  }

  async exportPackFile(packId: string): Promise<Blob> {
    const pack = this.pack(packId)
    if (!pack || pack.stickers.length === 0) throw new StickerError('Il pacchetto non contiene sticker.')
    const stickers = []
    for (const sticker of pack.stickers) {
      const files = await this.files(sticker.id)
      stickers.push({ image: files.image, sound: files.sound, emojis: sticker.emojis, accessibilityText: null, title: sticker.title })
    }
    return encodePackFile({ name: pack.name, publisher: pack.publisher, tray: await this.trayPNG(pack), stickers })
  }

  /** The files the Android app hands to WhatsApp. */
  async whatsAppUpload(packId: string): Promise<WhatsAppPackUpload> {
    const pack = this.pack(packId)
    if (!pack) throw new StickerError('Pacchetto non trovato.')
    if (pack.stickers.length < Limits.minStickersPerPack) {
      throw new StickerError(`Per WhatsApp servono almeno ${Limits.minStickersPerPack} sticker nel pacchetto.`)
    }
    const tray = await this.trayPNG(pack)
    if (!tray) throw new StickerError('Non riesco a creare l\'icona del pacchetto.')
    const stickers: WhatsAppPackUpload['stickers'] = []
    for (const sticker of pack.stickers) {
      const files = await this.files(sticker.id)
      stickers.push({
        image: new Blob([files.image as BlobPart], { type: 'image/webp' }),
        sound: files.sound ? new Blob([files.sound as BlobPart], { type: 'audio/ogg' }) : null,
        emojis: canonicalEmojis(sticker.emojis),
      })
    }
    return {
      identifier: pack.id,
      name: pack.name,
      publisher: pack.publisher.trim() || 'StickerIt',
      version: String(pack.updatedAt),
      tray: new Blob([tray as BlobPart], { type: 'image/png' }),
      stickers,
    }
  }

  async exportZip(packId: string): Promise<Blob> {
    const pack = this.pack(packId)
    if (!pack || pack.stickers.length === 0) throw new StickerError('Il pacchetto non contiene sticker.')
    const stickers = []
    for (const sticker of pack.stickers) {
      const files = await this.files(sticker.id)
      stickers.push({ image: files.image, sound: files.sound, emojis: sticker.emojis })
    }
    return packZip(pack.name, pack.publisher, await this.trayPNG(pack), stickers)
  }

  /** Adds the stickers of a .stickerit file as a new pack; invalid stickers are skipped. */
  async importPackFile(file: Blob): Promise<ImportResult> {
    // 30 stickers with sounds stay well below this; larger files are not StickerIt packs.
    if (file.size > maxPackFileBytes) throw new StickerError('Il pacchetto è troppo grande (più di 64 MB): non è un pacchetto creato con StickerIt.')
    const decoded = decodePackFile(await file.text())
    const pack = this.createPack(decoded.name, decoded.publisher)
    const accepted: StoredSticker[] = []
    let skipped = 0
    for (const entry of decoded.stickers.slice(0, Limits.maxStickersPerPack)) {
      try {
        const info = validateAnimatedSticker(entry.image)
        if (entry.sound) validateSound(entry.sound)
        const frames = await decodeAnimation(entry.image)
        const thumbnail = await pngFromCanvas(frames[0].image, 256)
        const sticker: StoredSticker = {
          id: newID(),
          createdAt: Date.now(),
          emojis: canonicalEmojis(entry.emojis),
          durationMs: info.totalDurationMs,
          frameCount: info.frames.length,
          imageBytes: entry.image.length,
          soundBytes: entry.sound?.length ?? 0,
          title: entry.title,
        }
        const entries: [IDBValidKey, unknown][] = [
          [fileKey(sticker.id, 'image'), entry.image],
          [fileKey(sticker.id, 'thumb'), thumbnail],
        ]
        if (entry.sound) entries.push([fileKey(sticker.id, 'sound'), entry.sound])
        await setMany(entries, database)
        accepted.push(sticker)
      } catch (error) {
        console.warn('Sticker scartato', error)
        skipped++
      }
    }
    skipped += Math.max(0, decoded.stickers.length - Limits.maxStickersPerPack)
    if (accepted.length === 0) {
      await this.deletePack(pack.id)
      throw new StickerError('Nessuno sticker del pacchetto rispetta i requisiti di WhatsApp.')
    }
    this.updatePack(pack.id, (current) => ({ ...current, stickers: accepted, trayStickerId: accepted[0].id }))
    return { packId: pack.id, imported: accepted.length, skipped }
  }

  async storageEstimate(): Promise<number | null> {
    try {
      const estimate = await navigator.storage?.estimate?.()
      return estimate?.usage ?? null
    } catch {
      return null
    }
  }

  async clearAll() {
    const ids = this.snapshot.packs.flatMap((pack) => pack.stickers.map((sticker) => sticker.id))
    this.commit([])
    await this.deleteFiles(ids)
    await del(documentKey, database).catch(() => undefined)
  }
}

export const library = new LibraryStore()
