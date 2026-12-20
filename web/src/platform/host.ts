import { toBase64 } from '../engine/pack.ts'

/**
 * The program around this interface. The same pages run in three places:
 * - a browser (the website);
 * - the Windows program, which hosts them in WebView2 and answers requests to /api/... on the
 *   page's own origin (so there is no CORS or mixed content);
 * - the Android app, which hosts them in a WebView and exposes a JavaScript bridge.
 */

export type HostKind = 'web' | 'windows' | 'android'

interface WebView2Bridge {
  postMessage(message: unknown): void
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void
}

/** `window.StickerItAndroid`, added by the Android app with addJavascriptInterface. */
interface AndroidBridge {
  /** Starts `method`; the app answers with `__stickerItHost.resolve(callbackId, json)` or `.reject(callbackId, message)`. */
  call(method: string, payload: string, callbackId: string): void
  /** Files travel in base64 chunks, then calls refer to them by token. */
  uploadBegin(name: string, mime: string): string
  uploadChunk(token: string, base64: string): boolean
  uploadEnd(token: string): boolean
}

const globals = globalThis as {
  chrome?: { webview?: WebView2Bridge }
  StickerItAndroid?: AndroidBridge
  __stickerItHost?: unknown
}

const android = globals.StickerItAndroid
const webview2 = globals.chrome?.webview

export const hostKind: HostKind = android ? 'android' : webview2 ? 'windows' : 'web'

export interface HostInfo {
  version: string
  lanAddress?: string | null
}

export interface LinkDownloadStatus {
  state: 'preparing' | 'downloading' | 'processing' | 'done' | 'error' | 'cancelled'
  /** 0...1, or null when unknown. */
  progress: number | null
  message: string
  title: string | null
  files: { url: string; name: string }[]
}

export interface PhoneShare {
  /** Page opened by the phone's camera (inside the QR code): it opens the StickerIt app. */
  pageURL: string
  /** Plain download link of the .stickerit file. */
  downloadURL: string
  expiresAt: number
}

/** Files and links handed to the app from outside: "Open with", "Share", a QR code. */
export interface IncomingItems {
  files: { url: string; name: string }[]
  links: string[]
}

export interface WhatsAppPackUpload {
  identifier: string
  name: string
  publisher: string
  /** Changes whenever the pack changes, so WhatsApp knows it has to reload it. */
  version: string
  tray: Blob
  stickers: { image: Blob; sound: Blob | null; emojis: string[] }[]
}

export interface WhatsAppState {
  /** WhatsApp or WhatsApp Business is installed. */
  installed: boolean
  /** The pack is in WhatsApp (in every installed WhatsApp app). */
  added: boolean
  /** Version of the files the app last handed to WhatsApp. */
  syncedVersion: string | null
}

export type WhatsAppAddResult = 'added' | 'updated' | 'cancelled'

// MARK: - Events from the app

type IncomingListener = (items: IncomingItems) => void
type ResumeListener = () => void

const incomingListeners = new Set<IncomingListener>()
const resumeListeners = new Set<ResumeListener>()
const queuedIncoming: IncomingItems[] = []
let backHandler: (() => boolean) | null = null

function deliverIncoming(items: IncomingItems) {
  if (items.files.length === 0 && items.links.length === 0) return
  if (incomingListeners.size === 0) {
    queuedIncoming.push(items)
    return
  }
  for (const listener of incomingListeners) listener(items)
}

function handleEvent(type: string, data: unknown) {
  if (type === 'incoming') {
    const value = (data ?? {}) as Partial<IncomingItems>
    deliverIncoming({ files: value.files ?? [], links: value.links ?? [] })
  } else if (type === 'resume') {
    for (const listener of resumeListeners) listener()
  }
}

/** Files or links opened with the app; items that arrived before the first listener are replayed. */
export function onIncoming(listener: IncomingListener): () => void {
  incomingListeners.add(listener)
  for (const items of queuedIncoming.splice(0)) listener(items)
  return () => {
    incomingListeners.delete(listener)
  }
}

/** The app came back to the foreground (Android). */
export function onResume(listener: ResumeListener): () => void {
  resumeListeners.add(listener)
  return () => {
    resumeListeners.delete(listener)
  }
}

/** The system back button (Android): the handler returns false when there is nothing to close. */
export function setBackHandler(handler: (() => boolean) | null) {
  backHandler = handler
}

// MARK: - Android bridge

interface Pending {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
}

const pending = new Map<string, Pending>()
let nextCallback = 0

globals.__stickerItHost = {
  resolve(id: string, json: string) {
    const entry = pending.get(id)
    if (!entry) return
    pending.delete(id)
    try {
      entry.resolve(json ? JSON.parse(json) : null)
    } catch (error) {
      entry.reject(error instanceof Error ? error : new Error(String(error)))
    }
  },
  reject(id: string, message: string) {
    const entry = pending.get(id)
    if (!entry) return
    pending.delete(id)
    entry.reject(new Error(message || 'Operazione non riuscita.'))
  },
  emit(type: string, json: string) {
    try {
      handleEvent(type, json ? JSON.parse(json) : null)
    } catch (error) {
      console.error('Evento non valido dall\'app', type, error)
    }
  },
  back(): boolean {
    try {
      return backHandler?.() ?? false
    } catch {
      return false
    }
  },
}

function androidCall<T>(method: string, args: unknown = {}): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (!android) {
      reject(new Error('Funzione disponibile solo nell\'app per Android.'))
      return
    }
    const id = `c${++nextCallback}`
    pending.set(id, { resolve: resolve as (value: unknown) => void, reject })
    try {
      android.call(method, JSON.stringify(args), id)
    } catch (error) {
      pending.delete(id)
      reject(error instanceof Error ? error : new Error(String(error)))
    }
  })
}

async function androidUpload(blob: Blob, name: string): Promise<string> {
  if (!android) throw new Error('Funzione disponibile solo nell\'app per Android.')
  const token = android.uploadBegin(name, blob.type || 'application/octet-stream')
  if (!token) throw new Error('L\'app non riesce a ricevere il file.')
  const chunkSize = 384 * 1024
  for (let offset = 0; offset < blob.size; offset += chunkSize) {
    const bytes = new Uint8Array(await blob.slice(offset, offset + chunkSize).arrayBuffer())
    if (!android.uploadChunk(token, toBase64(bytes))) throw new Error('Trasferimento del file all\'app non riuscito.')
  }
  if (!android.uploadEnd(token)) throw new Error('Trasferimento del file all\'app non riuscito.')
  return token
}

// MARK: - Windows program

if (webview2) {
  webview2.addEventListener('message', (event) => {
    const message = event.data as { type?: string; data?: unknown } | null
    if (message && typeof message.type === 'string') handleEvent(message.type, message.data)
  })
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/${path}`, init)
  const text = await response.text()
  let body: unknown = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = { error: text }
  }
  if (!response.ok) {
    const message = (body as { error?: string } | null)?.error
    throw new Error(message || `Errore del programma (${response.status}).`)
  }
  return body as T
}

const jsonBody = (value: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(value),
})

function unsupported(): never {
  throw new Error('Funzione non disponibile qui.')
}

// MARK: - Public interface

export const host = {
  kind: hostKind,
  /** Links from YouTube and other sites are downloaded by the app. */
  canDownloadLinks: hostKind !== 'web',
  linkPlaceholder: hostKind === 'android' ? 'Link di YouTube o SoundCloud' : 'Link di YouTube, TikTok, Instagram…',
  /** QR code that sends a pack to a phone on the same Wi-Fi. */
  canSendToPhone: hostKind === 'windows',
  /** Packs go straight into WhatsApp. */
  canAddToWhatsApp: hostKind === 'android',

  /** The page is ready to receive files opened with the app. */
  ready() {
    if (hostKind === 'android') void androidCall('app.ready').catch(() => undefined)
    else if (hostKind === 'windows') void api('ready', { method: 'POST' }).catch(() => undefined)
  },

  info(): Promise<HostInfo> {
    if (hostKind === 'android') return androidCall<HostInfo>('app.info')
    if (hostKind === 'windows') return api<HostInfo>('info')
    return Promise.resolve({ version: 'web' })
  },

  startLinkDownload(url: string, mode: 'video' | 'audio'): Promise<{ id: string }> {
    if (hostKind === 'android') return androidCall('link.start', { url, mode })
    if (hostKind === 'windows') return api('link/start', jsonBody({ url, mode }))
    return Promise.reject(new Error('Per i link usa l\'app per iPhone o Android o il programma per Windows.'))
  },

  linkStatus(id: string): Promise<LinkDownloadStatus> {
    if (hostKind === 'android') return androidCall('link.status', { id })
    if (hostKind === 'windows') return api(`link/status?id=${encodeURIComponent(id)}`)
    return Promise.reject(new Error('Download non disponibile.'))
  },

  async cancelLinkDownload(id: string): Promise<void> {
    if (hostKind === 'android') await androidCall('link.cancel', { id })
    else if (hostKind === 'windows') await api(`link/cancel?id=${encodeURIComponent(id)}`, { method: 'POST' })
  },

  /** A file the app made available to the page (downloads, files opened with the app). */
  async fetchFile(url: string, name: string): Promise<File> {
    const response = await fetch(url)
    if (!response.ok) throw new Error('Il file non è più disponibile.')
    const blob = await response.blob()
    return new File([blob], name, { type: blob.type })
  },

  /** Native "Save as"; false when the user cancels. */
  async saveFile(blob: Blob, name: string): Promise<boolean> {
    if (hostKind === 'android') {
      const token = await androidUpload(blob, name)
      return (await androidCall<{ saved: boolean }>('file.save', { token, name, mime: blob.type })).saved
    }
    if (hostKind === 'windows') return (await api<{ saved: boolean }>(`save?name=${encodeURIComponent(name)}`, { method: 'POST', body: blob })).saved
    return unsupported()
  },

  /** The system share sheet (Android). */
  async shareFile(blob: Blob, name: string, title: string): Promise<boolean> {
    if (hostKind !== 'android') return unsupported()
    const token = await androidUpload(blob, name)
    return (await androidCall<{ shared: boolean }>('file.share', { token, name, mime: blob.type, title })).shared
  },

  sharePack(blob: Blob, name: string): Promise<PhoneShare> {
    if (hostKind !== 'windows') return Promise.reject(new Error('Funzione disponibile nel programma per Windows.'))
    return api<PhoneShare>(`share?name=${encodeURIComponent(name)}`, { method: 'POST', body: blob })
  },

  async stopSharing(): Promise<void> {
    if (hostKind === 'windows') await api('share/stop', { method: 'POST' })
  },

  whatsAppState(identifier: string): Promise<WhatsAppState> {
    if (hostKind !== 'android') return Promise.resolve({ installed: false, added: false, syncedVersion: null })
    return androidCall<WhatsAppState>('whatsapp.state', { identifier })
  },

  /** Hands the pack's files to the app, then asks WhatsApp to add it (or just refreshes it). */
  async addToWhatsApp(pack: WhatsAppPackUpload, onProgress?: (fraction: number) => void): Promise<WhatsAppAddResult> {
    if (hostKind !== 'android') return unsupported()
    const total = pack.stickers.length + 1
    const tray = await androidUpload(pack.tray, 'tray.png')
    onProgress?.(1 / total)
    const stickers: { image: string; sound: string | null; emojis: string[] }[] = []
    for (const [index, sticker] of pack.stickers.entries()) {
      stickers.push({
        image: await androidUpload(sticker.image, `${index + 1}.webp`),
        sound: sticker.sound ? await androidUpload(sticker.sound, `${index + 1}.opus`) : null,
        emojis: sticker.emojis,
      })
      onProgress?.((index + 2) / total)
    }
    const result = await androidCall<{ result: WhatsAppAddResult }>('whatsapp.add', {
      identifier: pack.identifier,
      name: pack.name,
      publisher: pack.publisher,
      version: pack.version,
      tray,
      stickers,
    })
    return result.result
  },

  async removeFromWhatsApp(identifier: string): Promise<void> {
    if (hostKind === 'android') await androidCall('whatsapp.remove', { identifier })
  },

  async openExternal(url: string): Promise<void> {
    if (hostKind === 'android') await androidCall('app.open', { url })
    else if (hostKind === 'windows') await api('open', jsonBody({ url }))
    else window.open(url, '_blank', 'noopener')
  },

  /** Keeps the system bars (Android) or the title bar (Windows) in step with the page's theme (colours as CSS hex). */
  setTheme(dark: boolean, top: string, bottom: string) {
    if (hostKind === 'android') void androidCall('app.theme', { dark, top, bottom }).catch(() => undefined)
    else if (hostKind === 'windows') void api('theme', jsonBody({ dark, top, bottom })).catch(() => undefined)
  },
}
