import type { StickerSources } from '../../engine/composer.ts'
import { type OpenedMedia, loudestStart, type Waveform } from '../../engine/media.ts'
import {
  type CaptionPosition,
  type CaptionStyle,
  clampCrop,
  type CropSpec,
  defaultAudioOptions,
  defaultCrop,
  type ImageMotion,
  type Recipe,
  type RenderStyle,
  type StickerShape,
  type WaveformStyle,
} from '../../engine/types.ts'
import type { Settings } from '../../store/settings.ts'

export type VisualKind = 'video' | 'image' | 'waveform'
export type EditorTab = 'trim' | 'visual' | 'shape' | 'text' | 'sound'

export interface EditorState {
  /** File whose sound is used (it can be the video itself). */
  audioMedia: OpenedMedia | null
  videoMedia: OpenedMedia | null
  pictureMedia: OpenedMedia | null
  visualKind: VisualKind
  waveformStyle: WaveformStyle
  motion: ImageMotion
  start: number
  duration: number
  visualStart: number
  crop: CropSpec
  shape: StickerShape
  outline: boolean
  captionText: string
  captionPosition: CaptionPosition
  captionStyle: CaptionStyle
  includeSound: boolean
  normalize: boolean
  gainDB: number
}

export const maxCaptionLength = 60

export function initialState(media: OpenedMedia, settings: Settings): EditorState {
  const base: EditorState = {
    audioMedia: null,
    videoMedia: null,
    pictureMedia: null,
    visualKind: 'waveform',
    waveformStyle: 'coral',
    motion: 'breathe',
    start: 0,
    duration: 3,
    visualStart: 0,
    crop: defaultCrop(),
    shape: settings.defaultShape,
    outline: settings.defaultOutline,
    captionText: '',
    captionPosition: 'bottom',
    captionStyle: 'white',
    includeSound: true,
    normalize: settings.normalizeAudio,
    gainDB: 0,
  }
  if (media.kind === 'video' && media.video) {
    base.videoMedia = media
    base.audioMedia = media.audio ? media : null
    base.visualKind = 'video'
  } else if (media.kind === 'audio') {
    base.audioMedia = media
    base.visualKind = 'waveform'
    if (media.picture) {
      // Song downloaded with its cover.
      base.pictureMedia = media
      base.visualKind = 'image'
    }
  } else {
    base.pictureMedia = media
    base.visualKind = 'image'
    base.includeSound = false
  }
  const total = timelineDuration(base)
  if (total !== null) base.duration = Math.min(3, Math.max(0.5, total))
  return base
}

/** Length of the file the selection refers to: the sound, or a silent video. */
export function timelineDuration(state: EditorState): number | null {
  if (state.audioMedia?.audio) return state.audioMedia.audio.duration
  if (state.visualKind === 'video' && state.videoMedia?.video) return state.videoMedia.video.duration
  return null
}

export function followsAudio(state: EditorState): boolean {
  return state.visualKind === 'video' && state.videoMedia !== null && state.videoMedia === state.audioMedia
}

/** The video is a different file from the sound, so it has its own start. */
export function hasSeparateVideo(state: EditorState): boolean {
  return state.visualKind === 'video' && state.videoMedia !== null && state.audioMedia !== null && state.videoMedia !== state.audioMedia
}

export function maxDuration(state: EditorState): number {
  const total = timelineDuration(state)
  return total === null ? 10 : Math.max(0.1, Math.min(10, total))
}

export function clampSelection(state: EditorState, start: number, duration: number): { start: number; duration: number } {
  const total = timelineDuration(state)
  const longest = maxDuration(state)
  const length = Math.min(longest, Math.max(Math.min(0.5, longest), duration))
  if (total === null) return { start: 0, duration: length }
  return { start: Math.min(Math.max(0, total - length), Math.max(0, start)), duration: length }
}

export function sourceSize(state: EditorState): { width: number; height: number } {
  if (state.visualKind === 'video' && state.videoMedia?.video) return state.videoMedia.video
  if (state.visualKind === 'image' && state.pictureMedia?.picture) return state.pictureMedia.picture
  return { width: 512, height: 512 }
}

export function renderStyle(state: EditorState): RenderStyle {
  const size = sourceSize(state)
  const text = state.captionText.trim()
  return {
    crop: clampCrop(state.crop, size.width, size.height),
    shape: state.shape,
    outline: state.outline,
    caption: text ? { text, position: state.captionPosition, style: state.captionStyle } : null,
  }
}

export function hasSound(state: EditorState): boolean {
  return state.includeSound && state.audioMedia?.audio != null
}

export function recipe(state: EditorState): Recipe {
  const separate = hasSeparateVideo(state)
  const silentVideo = state.visualKind === 'video' && !state.audioMedia
  return {
    start: state.start,
    duration: state.duration,
    visualStart: separate ? state.visualStart : silentVideo ? state.start : 0,
    style: renderStyle(state),
    motion: state.motion,
    audio: { ...defaultAudioOptions(), normalize: state.normalize, gainDB: state.gainDB },
    includeSound: hasSound(state),
    framesPerSecond: null,
  }
}

export function sources(state: EditorState): StickerSources | null {
  const audio = hasSound(state) ? state.audioMedia!.audio : null
  switch (state.visualKind) {
    case 'video':
      if (!state.videoMedia?.video) return null
      return { audio, visual: { kind: 'video', video: state.videoMedia.video, followsAudio: followsAudio(state) } }
    case 'image':
      if (!state.pictureMedia?.picture) return null
      return { audio, visual: { kind: 'image', picture: state.pictureMedia.picture } }
    case 'waveform':
      return { audio, visual: { kind: 'waveform', style: state.waveformStyle } }
  }
}

/** For songs, start at the loudest part (usually the chorus). */
export function suggestedStart(waveform: Waveform, duration: number): number {
  if (waveform.duration < 20) return 0
  return Math.max(0, loudestStart(waveform, duration))
}

export function titleFor(state: EditorState): string {
  return (state.videoMedia ?? state.audioMedia ?? state.pictureMedia)?.name ?? 'Sticker'
}
