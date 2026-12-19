import { ALL_FORMATS, AudioBufferSink, BlobSource, CanvasSink, Input, type InputAudioTrack, type InputVideoTrack } from 'mediabunny'

import { Limits, StickerError } from './limits.ts'
import type { Drawable } from './render.ts'
import { mixToMono, resample } from './resample.ts'

export type MediaKind = 'video' | 'audio' | 'image'

const videoExtensions = ['mp4', 'mov', 'm4v', 'webm', 'mkv', '3gp', 'avi', 'qt']
const audioExtensions = ['mp3', 'm4a', 'aac', 'wav', 'wave', 'ogg', 'oga', 'opus', 'flac', 'caf', 'aif', 'aiff', 'weba', 'amr']
const imageExtensions = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic', 'heif', 'avif', 'bmp']

export const acceptedFileTypes = [
  'video/*',
  'audio/*',
  'image/*',
  ...[...videoExtensions, ...audioExtensions, ...imageExtensions].map((extension) => `.${extension}`),
].join(',')

export function mediaKind(file: File): MediaKind | null {
  const extension = file.name.split('.').pop()?.toLowerCase() ?? ''
  if (file.type.startsWith('video/') || videoExtensions.includes(extension)) return 'video'
  if (file.type.startsWith('audio/') || audioExtensions.includes(extension)) return 'audio'
  if (file.type.startsWith('image/') || imageExtensions.includes(extension)) return 'image'
  return null
}

export function displayName(file: File): string {
  const base = file.name.replace(/\.[^.]+$/, '').trim()
  return base || 'Senza titolo'
}

// MARK: - Waveform

export interface Waveform {
  /** Loudest absolute sample in each bucket. */
  peaks: Float32Array
  bucketsPerSecond: number
  duration: number
}

export const emptyWaveform: Waveform = { peaks: new Float32Array(0), bucketsPerSecond: 50, duration: 0 }

export function waveformPeak(waveform: Waveform, from: number, to: number): number {
  const start = Math.max(0, Math.floor(from * waveform.bucketsPerSecond))
  const end = Math.min(waveform.peaks.length, Math.ceil(to * waveform.bucketsPerSecond))
  let peak = 0
  for (let i = start; i < end; i++) peak = Math.max(peak, waveform.peaks[i])
  return peak
}

/** Start of the loudest stretch of `length` seconds, to jump to the chorus or the punchline. */
export function loudestStart(waveform: Waveform, length: number): number {
  const window = Math.max(1, Math.round(length * waveform.bucketsPerSecond))
  const peaks = waveform.peaks
  if (peaks.length <= window) return 0
  let sum = 0
  for (let i = 0; i < window; i++) sum += peaks[i] * peaks[i]
  let best = sum
  let bestIndex = 0
  for (let i = window; i < peaks.length; i++) {
    sum += peaks[i] * peaks[i] - peaks[i - window] * peaks[i - window]
    if (sum > best) {
      best = sum
      bestIndex = i - window + 1
    }
  }
  return bestIndex / waveform.bucketsPerSecond
}

// MARK: - Sources

export interface AudioSource {
  readonly duration: number
  /** Mono 48 kHz samples between `start` and `start + duration`. */
  segment(start: number, duration: number): Promise<Float32Array>
  analyze(onProgress?: (fraction: number) => void, signal?: AbortSignal): Promise<Waveform>
  dispose(): void
}

export interface VideoFrame {
  image: CanvasImageSource
  timestamp: number
}

export interface VideoSource {
  readonly width: number
  readonly height: number
  readonly duration: number
  frameAt(time: number): Promise<Drawable>
  /** Frames from `start` to `end` in order, as fast as they decode. */
  stream(start: number, end: number): AsyncGenerator<VideoFrame>
  /** Frames at the given times, in order; `image` is only valid until the next one is requested. */
  framesAt(times: number[]): AsyncGenerator<Drawable>
  dispose(): void
}

export interface OpenedMedia {
  file: File
  name: string
  kind: MediaKind
  audio: AudioSource | null
  video: VideoSource | null
  picture: Drawable | null
}

const maxVideoDimension = 1024
const maxPictureDimension = 2048
const bucketsPerSecond = 50

function fitSize(width: number, height: number, max: number) {
  const scale = Math.min(1, max / Math.max(width, height))
  return { width: Math.max(2, Math.round(width * scale)), height: Math.max(2, Math.round(height * scale)) }
}

function channelsOf(buffer: AudioBuffer): Float32Array[] {
  return Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index))
}

/** Audio read with the browser's WebCodecs decoders, a stretch at a time. */
class StreamedAudio implements AudioSource {
  readonly duration: number
  private readonly track: InputAudioTrack

  constructor(track: InputAudioTrack, duration: number) {
    this.track = track
    this.duration = duration
  }

  async segment(start: number, duration: number): Promise<Float32Array> {
    const sink = new AudioBufferSink(this.track)
    const end = start + duration
    let rate = 0
    let mono: Float32Array | null = null
    for await (const { buffer, timestamp } of sink.buffers(start, end)) {
      if (!mono) {
        rate = buffer.sampleRate
        mono = new Float32Array(Math.max(1, Math.round(duration * rate)))
      }
      const data = mixToMono(channelsOf(buffer))
      const offset = Math.round((timestamp - start) * rate)
      const from = Math.max(0, -offset)
      const to = Math.min(data.length, mono.length - offset)
      if (to > from) mono.set(data.subarray(from, to), offset + from)
    }
    if (!mono) return new Float32Array(0)
    return resample(mono, rate, Limits.sampleRate)
  }

  async analyze(onProgress?: (fraction: number) => void, signal?: AbortSignal): Promise<Waveform> {
    const sink = new AudioBufferSink(this.track)
    const peaks = new Float32Array(Math.ceil(this.duration * bucketsPerSecond) + 1)
    let lastReport = 0
    for await (const { buffer, timestamp } of sink.buffers()) {
      signal?.throwIfAborted()
      const rate = buffer.sampleRate
      const channels = channelsOf(buffer)
      const length = buffer.length
      const samplesPerBucket = rate / bucketsPerSecond
      const firstBucket = timestamp * bucketsPerSecond
      for (let i = 0; i < length; i++) {
        let value = 0
        for (const channel of channels) value = Math.max(value, Math.abs(channel[i]))
        const bucket = Math.floor(firstBucket + i / samplesPerBucket)
        if (bucket >= 0 && bucket < peaks.length && value > peaks[bucket]) peaks[bucket] = value
      }
      if (onProgress && timestamp - lastReport > 1) {
        lastReport = timestamp
        onProgress(Math.min(1, timestamp / Math.max(0.001, this.duration)))
      }
    }
    onProgress?.(1)
    return { peaks, bucketsPerSecond, duration: this.duration }
  }

  dispose() {}
}

/** Audio decoded in one go by the Web Audio API, when WebCodecs cannot read the file. */
class DecodedAudio implements AudioSource {
  readonly duration: number
  private readonly samples: Float32Array

  constructor(samples: Float32Array) {
    this.samples = samples
    this.duration = samples.length / Limits.sampleRate
  }

  static async decode(file: Blob): Promise<DecodedAudio> {
    if (file.size > 400 * 1024 * 1024) throw new StickerError('Il file è troppo grande per essere letto dal browser.')
    const context = new OfflineAudioContext(1, 1, Limits.sampleRate)
    const buffer = await context.decodeAudioData(await file.arrayBuffer())
    return new DecodedAudio(mixToMono(channelsOf(buffer)))
  }

  async segment(start: number, duration: number): Promise<Float32Array> {
    const from = Math.max(0, Math.round(start * Limits.sampleRate))
    const to = Math.min(this.samples.length, from + Math.round(duration * Limits.sampleRate))
    return this.samples.slice(from, Math.max(from, to))
  }

  async analyze(onProgress?: (fraction: number) => void): Promise<Waveform> {
    const samplesPerBucket = Limits.sampleRate / bucketsPerSecond
    const peaks = new Float32Array(Math.ceil(this.samples.length / samplesPerBucket))
    for (let i = 0; i < this.samples.length; i++) {
      const bucket = Math.floor(i / samplesPerBucket)
      const value = Math.abs(this.samples[i])
      if (value > peaks[bucket]) peaks[bucket] = value
    }
    onProgress?.(1)
    return { peaks, bucketsPerSecond, duration: this.duration }
  }

  dispose() {}
}

/** Video frames decoded with WebCodecs (hardware accelerated where available). */
class StreamedVideo implements VideoSource {
  readonly width: number
  readonly height: number
  readonly duration: number
  private readonly track: InputVideoTrack
  private readonly firstTimestamp: number
  private readonly sink: CanvasSink

  constructor(track: InputVideoTrack, duration: number, firstTimestamp: number) {
    this.track = track
    this.duration = duration
    this.firstTimestamp = firstTimestamp
    const size = fitSize(track.displayWidth, track.displayHeight, maxVideoDimension)
    this.width = size.width
    this.height = size.height
    this.sink = new CanvasSink(track, { width: size.width, height: size.height, fit: 'fill' })
  }

  async frameAt(time: number): Promise<Drawable> {
    const wrapped = await this.sink.getCanvas(Math.max(this.firstTimestamp, time))
    if (!wrapped) throw new StickerError('Impossibile leggere il fotogramma del video.')
    return { image: wrapped.canvas, width: this.width, height: this.height }
  }

  async *stream(start: number, end: number): AsyncGenerator<VideoFrame> {
    const sink = new CanvasSink(this.track, { width: this.width, height: this.height, fit: 'fill', poolSize: 4 })
    for await (const wrapped of sink.canvases(Math.max(this.firstTimestamp, start), end)) {
      yield { image: wrapped.canvas, timestamp: wrapped.timestamp }
    }
  }

  async *framesAt(times: number[]): AsyncGenerator<Drawable> {
    const sink = new CanvasSink(this.track, { width: this.width, height: this.height, fit: 'fill', poolSize: 2 })
    let last: Drawable | null = null
    for await (const wrapped of sink.canvasesAtTimestamps(times.map((time) => Math.max(this.firstTimestamp, time)))) {
      if (wrapped) last = { image: wrapped.canvas, width: this.width, height: this.height }
      if (!last) last = await this.frameAt(this.firstTimestamp)
      yield last
    }
  }

  dispose() {}
}

/** Video frames from a <video> element: slower, but it reads what the browser can play. */
class ElementVideo implements VideoSource {
  readonly width: number
  readonly height: number
  readonly duration: number
  private readonly video: HTMLVideoElement
  private readonly url: string
  private readonly canvas: HTMLCanvasElement
  private queue: Promise<unknown> = Promise.resolve()

  private constructor(video: HTMLVideoElement, url: string) {
    this.video = video
    this.url = url
    this.duration = video.duration
    const size = fitSize(video.videoWidth, video.videoHeight, maxVideoDimension)
    this.width = size.width
    this.height = size.height
    this.canvas = document.createElement('canvas')
    this.canvas.width = size.width
    this.canvas.height = size.height
  }

  static async open(file: Blob): Promise<ElementVideo> {
    const url = URL.createObjectURL(file)
    const video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    video.preload = 'auto'
    video.src = url
    try {
      await new Promise<void>((resolve, reject) => {
        video.onloadeddata = () => resolve()
        video.onerror = () => reject(new StickerError('Il browser non riesce a leggere questo video.'))
      })
      if (!video.videoWidth || !Number.isFinite(video.duration)) throw new StickerError('Il browser non riesce a leggere questo video.')
      return new ElementVideo(video, url)
    } catch (error) {
      URL.revokeObjectURL(url)
      throw error
    }
  }

  private seek(time: number): Promise<void> {
    const video = this.video
    const target = Math.max(0, Math.min(time, this.duration - 0.001))
    if (Math.abs(video.currentTime - target) < 0.0005 && video.readyState >= 2) return Promise.resolve()
    return new Promise((resolve) => {
      video.onseeked = () => resolve()
      video.currentTime = target
    })
  }

  private draw(): HTMLCanvasElement {
    const context = this.canvas.getContext('2d')!
    context.drawImage(this.video, 0, 0, this.width, this.height)
    return this.canvas
  }

  frameAt(time: number): Promise<Drawable> {
    const task = this.queue.then(async () => {
      await this.seek(time)
      const copy = document.createElement('canvas')
      copy.width = this.width
      copy.height = this.height
      copy.getContext('2d')!.drawImage(this.draw(), 0, 0)
      return { image: copy, width: this.width, height: this.height }
    })
    this.queue = task.catch(() => undefined)
    return task
  }

  async *stream(start: number, end: number): AsyncGenerator<VideoFrame> {
    for (let time = start; time < end; time += 1 / 15) {
      const frame = await this.frameAt(time)
      yield { image: frame.image, timestamp: time }
    }
  }

  async *framesAt(times: number[]): AsyncGenerator<Drawable> {
    for (const time of times) {
      await this.seek(time)
      yield { image: this.draw(), width: this.width, height: this.height }
    }
  }

  dispose() {
    this.video.removeAttribute('src')
    this.video.load()
    URL.revokeObjectURL(this.url)
  }
}

async function loadPicture(file: Blob): Promise<Drawable> {
  let bitmap: ImageBitmap | null = null
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    try {
      bitmap = await createImageBitmap(file)
    } catch {
      bitmap = null
    }
  }
  let image: CanvasImageSource
  let width: number
  let height: number
  if (bitmap) {
    image = bitmap
    width = bitmap.width
    height = bitmap.height
  } else {
    const url = URL.createObjectURL(file)
    try {
      const element = new Image()
      element.src = url
      await element.decode()
      image = element
      width = element.naturalWidth
      height = element.naturalHeight
    } catch {
      throw new StickerError('Formato immagine non supportato dal browser. Usa una foto JPEG, PNG o WebP.')
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    }
  }
  if (Math.max(width, height) <= maxPictureDimension) return { image, width, height }
  const size = fitSize(width, height, maxPictureDimension)
  const canvas = document.createElement('canvas')
  canvas.width = size.width
  canvas.height = size.height
  const context = canvas.getContext('2d')!
  context.imageSmoothingQuality = 'high'
  context.drawImage(image, 0, 0, size.width, size.height)
  if (bitmap) bitmap.close()
  return { image: canvas, width: size.width, height: size.height }
}

/** Opens a video, a sound or a picture with whatever the browser can decode. */
export async function openMedia(file: File): Promise<OpenedMedia> {
  let kind = mediaKind(file)
  if (!kind) throw new StickerError('Formato non riconosciuto. Usa un video, un audio o una foto.')
  const name = displayName(file)
  if (kind === 'image') {
    return { file, name, kind, audio: null, video: null, picture: await loadPicture(file) }
  }

  let audio: AudioSource | null = null
  let video: VideoSource | null = null
  let input: Input | null = null
  let hasAudioTrack = false
  try {
    input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
    if (!(await input.canRead())) input = null
  } catch {
    input = null
  }

  if (input) {
    const duration = await input.computeDuration().catch(() => 0)
    const audioTrack = await input.getPrimaryAudioTrack().catch(() => null)
    hasAudioTrack = audioTrack !== null
    if (audioTrack && (await audioTrack.canDecode().catch(() => false))) {
      audio = new StreamedAudio(audioTrack, duration || (await audioTrack.computeDuration()))
    }
    if (kind === 'video') {
      const videoTrack = await input.getPrimaryVideoTrack().catch(() => null)
      if (!videoTrack) {
        // A video container with sound only (for example a voice memo saved as .mp4).
        if (hasAudioTrack) kind = 'audio'
      } else if (await videoTrack.canDecode().catch(() => false)) {
        const first = await videoTrack.getFirstTimestamp().catch(() => 0)
        video = new StreamedVideo(videoTrack, duration || (await videoTrack.computeDuration()), first)
      } else {
        video = await ElementVideo.open(file).catch(() => null)
        if (!video) {
          const codec = (await videoTrack.getCodec().catch(() => null)) ?? 'sconosciuto'
          throw new StickerError(
            codec === 'hevc'
              ? 'Il video è in formato HEVC (tipico dell\'iPhone) e questo browser non riesce a leggerlo. Prova con Chrome o Edge aggiornati, oppure esporta il video in formato "Più compatibile".'
              : `Il browser non riesce a leggere il video (codec ${codec}). Prova con Chrome o Edge aggiornati.`,
          )
        }
      }
    }
  } else if (kind === 'video') {
    video = await ElementVideo.open(file).catch(() => null)
  }

  if (!audio && (kind === 'audio' || hasAudioTrack || !input)) {
    audio = await DecodedAudio.decode(file).catch(() => null)
  }

  if (kind === 'audio' && !audio) throw new StickerError('Impossibile leggere l\'audio di questo file.')
  if (kind === 'video' && !video) throw new StickerError('Impossibile leggere questo video.')
  return { file, name, kind, audio, video, picture: null }
}

export function disposeMedia(media: OpenedMedia | null) {
  if (!media) return
  media.audio?.dispose()
  media.video?.dispose()
  if (media.picture?.image instanceof ImageBitmap) media.picture.image.close()
}
