import { host } from './host.ts'

/** Saves a file: native dialog in the Windows program and in the Android app, download in the browser. */
export async function saveBlob(blob: Blob, name: string): Promise<boolean> {
  if (host.kind !== 'web') return host.saveFile(blob, name)
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.rel = 'noopener'
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
  return true
}

/** Whether the system share sheet can take this file (phones, some desktop browsers, the Android app). */
export function canShareFile(file: File): boolean {
  if (host.kind === 'android') return true
  if (host.kind === 'windows') return false
  try {
    return typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })
  } catch {
    return false
  }
}

/** Opens the system share sheet; false when the user closes it. */
export async function shareFile(file: File, title: string): Promise<boolean> {
  if (host.kind === 'android') return host.shareFile(file, file.name, title)
  try {
    await navigator.share({ files: [file], title })
    return true
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return false
    throw error
  }
}

/** On phones a file is shared (to WhatsApp, Drive, AirDrop…); on computers it is saved. */
export const prefersSharing = host.kind === 'android' || (host.kind === 'web' && /iPhone|iPad|Android/i.test(navigator.userAgent))

/** Shares or saves, whichever suits the device. */
export async function deliverFile(blob: Blob, name: string, title: string): Promise<boolean> {
  const file = new File([blob], name, { type: blob.type })
  if (prefersSharing && canShareFile(file)) return shareFile(file, title)
  return saveBlob(blob, name)
}

/** Opens the system file picker and resolves with the chosen files (empty when cancelled). */
export function pickFiles(accept: string, multiple = false): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.multiple = multiple
    input.style.display = 'none'
    let settled = false
    const finish = (files: File[]) => {
      if (settled) return
      settled = true
      input.remove()
      resolve(files)
    }
    input.addEventListener('change', () => finish(Array.from(input.files ?? [])))
    input.addEventListener('cancel', () => finish([]))
    document.body.appendChild(input)
    input.click()
  })
}
