import { useSyncExternalStore } from 'react'

import type { StickerShape } from '../engine/types.ts'
import { host } from '../platform/host.ts'

export type ThemePreference = 'system' | 'light' | 'dark'

export interface Settings {
  publisher: string
  defaultShape: StickerShape
  defaultOutline: boolean
  normalizeAudio: boolean
  theme: ThemePreference
  lastPackId: string | null
}

const storageKey = 'stickerit.settings'

const defaults: Settings = {
  publisher: '',
  defaultShape: 'rounded',
  defaultOutline: true,
  normalizeAudio: true,
  theme: 'system',
  lastPackId: null,
}

function read(): Settings {
  try {
    const raw = localStorage.getItem(storageKey)
    if (!raw) return defaults
    const parsed = JSON.parse(raw) as Partial<Settings>
    return {
      ...defaults,
      ...parsed,
      defaultShape: ['square', 'rounded', 'circle'].includes(parsed.defaultShape as string) ? (parsed.defaultShape as StickerShape) : defaults.defaultShape,
    }
  } catch {
    return defaults
  }
}

let current = read()
const listeners = new Set<() => void>()

export function getSettings(): Settings {
  return current
}

export function updateSettings(change: Partial<Settings>) {
  current = { ...current, ...change }
  try {
    localStorage.setItem(storageKey, JSON.stringify(current))
  } catch {
    // Private browsing: keep the values for this session only.
  }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useSettings(): Settings {
  return useSyncExternalStore(subscribe, getSettings, getSettings)
}

/** Applies the colour theme to the document and follows the system setting. */
export function applyTheme() {
  const media = window.matchMedia('(prefers-color-scheme: dark)')
  const apply = () => {
    const preference = current.theme
    const dark = preference === 'dark' || (preference === 'system' && media.matches)
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#161616' : '#F5F5F3')
    const styles = getComputedStyle(document.documentElement)
    host.setTheme(dark, styles.getPropertyValue('--bg-sidebar').trim(), styles.getPropertyValue('--bg-app').trim())
  }
  apply()
  media.addEventListener('change', apply)
  subscribe(apply)
}
