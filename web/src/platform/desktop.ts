/**
 * Bridge to the Windows program, which hosts this same interface in WebView2 and answers
 * requests to /api/... on the page's own origin (so there is no CORS or mixed content).
 */

declare const __DESKTOP__: boolean

interface WebViewBridge {
  postMessage(message: unknown): void
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void
  removeEventListener(type: 'message', listener: (event: MessageEvent) => void): void
}

const webview = (globalThis as { chrome?: { webview?: WebViewBridge } }).chrome?.webview

export const isDesktop: boolean = Boolean(webview) || (typeof __DESKTOP__ !== 'undefined' && __DESKTOP__)

export interface DesktopInfo {
  version: string
  lanAddress: string | null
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
  /** Link opened by the StickerIt iPhone app (inside the QR code). */
  importURL: string
  /** Plain download link, for other phones and computers on the same network. */
  downloadURL: string
  expiresAt: number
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

export const desktop = {
  info: () => api<DesktopInfo>('info'),

  /** Shows the Windows "Save as" dialog; false when the user cancels. */
  async saveFile(blob: Blob, suggestedName: string): Promise<boolean> {
    const result = await api<{ saved: boolean }>(`save?name=${encodeURIComponent(suggestedName)}`, { method: 'POST', body: blob })
    return result.saved
  },

  startLinkDownload: (url: string, mode: 'video' | 'audio') =>
    api<{ id: string }>('link/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url, mode }) }),

  linkStatus: (id: string) => api<LinkDownloadStatus>(`link/status?id=${encodeURIComponent(id)}`),

  cancelLinkDownload: (id: string) => api<unknown>(`link/cancel?id=${encodeURIComponent(id)}`, { method: 'POST' }),

  async fetchDownloadedFile(url: string, name: string): Promise<File> {
    const response = await fetch(url)
    if (!response.ok) throw new Error('Il file scaricato non è più disponibile.')
    const blob = await response.blob()
    return new File([blob], name, { type: blob.type })
  },

  sharePack: (blob: Blob, name: string) =>
    api<PhoneShare>(`share?name=${encodeURIComponent(name)}`, { method: 'POST', body: blob }),

  stopSharing: () => api<unknown>('share/stop', { method: 'POST' }),

  openExternal: (url: string) =>
    api<unknown>('open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) }),
}
