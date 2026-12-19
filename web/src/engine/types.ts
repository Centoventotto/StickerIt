/** Which part of the source fills the square sticker. */
export interface CropSpec {
  /** Point of the source (0...1, from the top-left corner) placed at the centre of the sticker. */
  centerX: number
  centerY: number
  /** 1 means the shorter side of the source exactly fills the square. */
  zoom: number
}

export const defaultCrop = (): CropSpec => ({ centerX: 0.5, centerY: 0.5, zoom: 1 })
export const maxZoom = 5

export type StickerShape = 'square' | 'rounded' | 'circle'
export type CaptionPosition = 'top' | 'middle' | 'bottom'
export type CaptionStyle = 'white' | 'yellow' | 'label'
export type ImageMotion = 'breathe' | 'pulse' | 'wobble' | 'bounce'
export type WaveformStyle = 'coral' | 'light' | 'dark'

export interface Caption {
  text: string
  position: CaptionPosition
  style: CaptionStyle
}

export interface AudioOptions {
  /** Extra gain in dB, applied after normalisation. */
  gainDB: number
  /** Brings the clip to `targetLUFS` (ITU-R BS.1770), as WhatsApp recommends. */
  normalize: boolean
  targetLUFS: number
  ceilingDB: number
  fadeInMs: number
  fadeOutMs: number
}

export const defaultAudioOptions = (): AudioOptions => ({
  gainDB: 0,
  normalize: true,
  targetLUFS: -16,
  ceilingDB: -1,
  fadeInMs: 6,
  fadeOutMs: 30,
})

export interface RenderStyle {
  crop: CropSpec
  shape: StickerShape
  outline: boolean
  caption: Caption | null
}

/** Everything chosen in the editor. */
export interface Recipe {
  /** Start of the clip in the sound file (or in the video when there is no sound), in seconds. */
  start: number
  duration: number
  /** Start of the picture when the video is a different file from the sound. */
  visualStart: number
  style: RenderStyle
  motion: ImageMotion
  audio: AudioOptions
  includeSound: boolean
  /** Frames per second; null picks one from the duration. */
  framesPerSecond: number | null
}

export interface MotionState {
  scale: number
  /** Radians, clockwise in screen space. */
  rotation: number
  /** Upward offset as a fraction of the sticker size. */
  offsetY: number
}

export const identityMotion: MotionState = { scale: 1, rotation: 0, offsetY: 0 }

export function motionState(motion: ImageMotion, time: number, level: number): MotionState {
  switch (motion) {
    case 'breathe':
      return { scale: 0.965 + 0.035 * Math.cos((2 * Math.PI * time) / 2), rotation: 0, offsetY: 0 }
    case 'pulse':
      return { scale: 0.88 + 0.12 * Math.max(0, Math.min(1, level)), rotation: 0, offsetY: 0 }
    case 'wobble':
      return { scale: 0.9, rotation: -0.07 * Math.sin((2 * Math.PI * time) / 1.1), offsetY: 0 }
    case 'bounce':
      return { scale: 0.88, rotation: 0, offsetY: 0.05 * Math.abs(Math.sin((Math.PI * time) / 0.55)) }
  }
}

export function automaticFramesPerSecond(duration: number): number {
  if (duration < 3.5) return 15
  if (duration < 6.5) return 12
  return 10
}

export function clampedDuration(duration: number): number {
  return Math.min(10, Math.max(0.5, duration))
}

/** Crop limited so that the source always covers the whole square. */
export function clampCrop(crop: CropSpec, width: number, height: number): CropSpec {
  if (width <= 0 || height <= 0) return crop
  const zoom = Math.min(maxZoom, Math.max(1, crop.zoom))
  const shorter = Math.min(width, height)
  const visibleX = shorter / width / zoom
  const visibleY = shorter / height / zoom
  return {
    zoom,
    centerX: Math.min(1 - visibleX / 2, Math.max(visibleX / 2, crop.centerX)),
    centerY: Math.min(1 - visibleY / 2, Math.max(visibleY / 2, crop.centerY)),
  }
}

/** Where the whole source is drawn so that the crop fills `square` (top-left coordinates). */
export function cropDrawRect(
  crop: CropSpec,
  width: number,
  height: number,
  square: { x: number; y: number; size: number },
): { x: number; y: number; width: number; height: number } {
  const clamped = clampCrop(crop, width, height)
  const shorter = Math.min(width, height)
  if (shorter <= 0) return { x: square.x, y: square.y, width: square.size, height: square.size }
  const scale = (square.size / shorter) * clamped.zoom
  const drawWidth = width * scale
  const drawHeight = height * scale
  return {
    x: square.x + square.size / 2 - clamped.centerX * drawWidth,
    y: square.y + square.size / 2 - clamped.centerY * drawHeight,
    width: drawWidth,
    height: drawHeight,
  }
}

/** Plays a short video again from `origin` when the clip is longer than what is left of it. */
export function wrappedTime(time: number, origin: number, length: number): number {
  if (length <= 0) return Math.max(0, time)
  const usable = length - origin
  if (usable <= 0.1) return Math.max(0, length - 0.05)
  if (time < length - 0.02) return Math.max(0, time)
  return origin + ((time - origin) % usable)
}
