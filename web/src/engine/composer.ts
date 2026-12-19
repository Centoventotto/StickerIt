import { encodeAnimationFitting, type RGBAFrame, type StillEncoder } from './animation.ts'
import { Limits, StickerError } from './limits.ts'
import { envelope, processAudio } from './loudness.ts'
import type { AudioSource, VideoSource } from './media.ts'
import type { OpusCodec } from './opus-core.ts'
import { type Drawable, pngFromCanvas, StickerRenderer, drawWaveform, waveformBarLevels, createCanvas, context2D } from './render.ts'
import {
  automaticFramesPerSecond,
  clampedDuration,
  identityMotion,
  type MotionState,
  motionState,
  type Recipe,
  type WaveformStyle,
  wrappedTime,
} from './types.ts'
import { validateAnimatedSticker } from './webp.ts'

export type VisualSource =
  | { kind: 'video'; video: VideoSource; followsAudio: boolean }
  | { kind: 'image'; picture: Drawable }
  | { kind: 'waveform'; style: WaveformStyle }

export interface StickerSources {
  /** Source of the sound; null for a silent sticker. */
  audio: AudioSource | null
  visual: VisualSource
}

export interface ComposedSticker {
  webp: Uint8Array
  sound: Uint8Array | null
  thumbnail: Blob
  durationMs: number
  frameCount: number
  quality: number
}

export type ComposeStage = 'sound' | 'frames' | 'compression'

export interface ComposeProgress {
  stage: ComposeStage
  /** Overall progress, 0...1. */
  fraction: number
}

export interface ComposeTools {
  opus: OpusCodec
  encoder: StillEncoder
}

/** Loudness over time on a 10 ms grid, for pictures that move with the sound. */
export function loudnessLevels(processed: Float32Array | null, duration: number): (time: number) => number {
  if (!processed || processed.length === 0) return () => 0.35
  const step = 0.01
  const times: number[] = []
  for (let time = 0; time <= duration + 0.5; time += step) times.push(time)
  const levels = envelope(processed, times)
  return (time) => levels[Math.min(levels.length - 1, Math.max(0, Math.round(time / step)))]
}

/** Averages a short window so the picture follows the beat without jitter. */
export function smoothedLevel(level: (time: number) => number, time: number): number {
  const offsets = [-0.06, -0.03, 0, 0.03, 0.06]
  return offsets.reduce((sum, offset) => sum + level(Math.max(0, time + offset)), 0) / offsets.length
}

export function videoOrigin(sources: StickerSources, recipe: Recipe): number {
  return sources.visual.kind === 'video' && sources.visual.followsAudio ? recipe.start : recipe.visualStart
}

const yieldToBrowser = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/** Builds the WebP animation and the Opus sound of a sticker. */
export async function composeSticker(
  sources: StickerSources,
  recipe: Recipe,
  tools: ComposeTools,
  progress: (value: ComposeProgress) => void = () => undefined,
  signal?: AbortSignal,
): Promise<ComposedSticker> {
  const duration = clampedDuration(recipe.duration)
  progress({ stage: 'sound', fraction: 0 })

  // 1. Sound
  let processed: Float32Array | null = null
  if (recipe.includeSound && sources.audio) {
    const pcm = await sources.audio.segment(recipe.start, duration)
    if (pcm.length > Limits.sampleRate * 0.05) processed = processAudio(pcm, recipe.audio)
  }
  let sound: Uint8Array | null = null
  if (processed) {
    sound = tools.opus.encode(processed)
    if (sound.length > Limits.maxSoundBytes) {
      throw new StickerError(`Il suono pesa ${Math.round(sound.length / 1024)} KB, oltre il limite di 256 KB di WhatsApp.`)
    }
  }
  signal?.throwIfAborted()
  progress({ stage: 'frames', fraction: 0.08 })

  // 2. Timing
  const fps = recipe.framesPerSecond ?? automaticFramesPerSecond(duration)
  const totalMs = Math.round(duration * 1000)
  const frameCount = Math.max(2, Math.round(duration * fps))
  const starts = Array.from({ length: frameCount + 1 }, (_, i) => Math.round((i * totalMs) / frameCount))
  const durations = Array.from({ length: frameCount }, (_, i) => starts[i + 1] - starts[i])
  const times = Array.from({ length: frameCount }, (_, i) => starts[i] / 1000)
  const level = loudnessLevels(processed, duration)

  // 3. Frames
  const renderer = new StickerRenderer(recipe.style)
  const frames: RGBAFrame[] = []
  const frameProgress = (fraction: number) => progress({ stage: 'frames', fraction: 0.08 + 0.42 * fraction })
  const push = (base: CanvasImageSource | null, motion: MotionState, index: number) => {
    renderer.compose(base, motion)
    frames.push({ pixels: renderer.pixels(), width: renderer.size, height: renderer.size, durationMs: durations[index] })
  }

  const visual = sources.visual
  if (visual.kind === 'video') {
    const origin = videoOrigin(sources, recipe)
    const videoTimes = times.map((time) => wrappedTime(origin + time, origin, visual.video.duration))
    let index = 0
    for await (const picture of visual.video.framesAt(videoTimes)) {
      signal?.throwIfAborted()
      push(renderer.baseSticker(picture), identityMotion, index)
      index++
      frameProgress(index / frameCount)
      if (index % 8 === 0) await yieldToBrowser()
      if (index >= frameCount) break
    }
    if (frames.length < frameCount) throw new StickerError('Impossibile leggere i fotogrammi del video.')
  } else if (visual.kind === 'image') {
    const base = renderer.baseSticker(visual.picture)
    for (let index = 0; index < frameCount; index++) {
      signal?.throwIfAborted()
      push(base, motionState(recipe.motion, times[index], smoothedLevel(level, times[index])), index)
      frameProgress((index + 1) / frameCount)
      if (index % 12 === 11) await yieldToBrowser()
    }
  } else {
    const wave = createCanvas(renderer.size, renderer.size)
    const waveContext = context2D(wave)
    for (let index = 0; index < frameCount; index++) {
      signal?.throwIfAborted()
      drawWaveform(waveContext, waveformBarLevels(times[index], level), visual.style, renderer.size)
      push(renderer.baseSticker({ image: wave, width: renderer.size, height: renderer.size }), identityMotion, index)
      frameProgress((index + 1) / frameCount)
      if (index % 12 === 11) await yieldToBrowser()
    }
  }

  // 4. Compression
  const initialQuality = frameCount > 90 ? 64 : frameCount > 50 ? 70 : 78
  const fitted = await encodeAnimationFitting(
    frames,
    Limits.targetAnimatedStickerBytes,
    initialQuality,
    tools.encoder,
    (attempt) => progress({ stage: 'compression', fraction: Math.min(0.97, 0.55 + 0.1 * attempt) }),
    signal,
  )
  validateAnimatedSticker(fitted.data)

  const first = createCanvas(renderer.size, renderer.size)
  context2D(first).putImageData(new ImageData(frames[0].pixels, renderer.size, renderer.size), 0, 0)
  const thumbnail = await pngFromCanvas(first, 256)
  progress({ stage: 'compression', fraction: 1 })

  return {
    webp: fitted.data,
    sound,
    thumbnail,
    durationMs: totalMs,
    frameCount: fitted.frameCount,
    quality: fitted.quality,
  }
}
