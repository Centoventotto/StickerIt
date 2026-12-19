import { AudioBufferSource, BufferTarget, CanvasSource, canEncodeAudio, canEncodeVideo, Mp4OutputFormat, Output } from 'mediabunny'

import { Limits, StickerError } from './limits.ts'
import type { OpusCodec } from './opus-core.ts'
import { webpInfo } from './webp.ts'

export interface DecodedAnimationFrame {
  image: HTMLCanvasElement
  durationMs: number
}

/** Full-canvas frames of an animated WebP, composited like a browser does (blend, dispose). */
export async function decodeAnimation(webp: Uint8Array): Promise<DecodedAnimationFrame[]> {
  const info = webpInfo(webp)
  const canvas = document.createElement('canvas')
  canvas.width = info.width
  canvas.height = info.height
  const context = canvas.getContext('2d')!
  if (!info.animated) {
    const bitmap = await createImageBitmap(new Blob([webp as BlobPart], { type: 'image/webp' }))
    context.drawImage(bitmap, 0, 0)
    bitmap.close()
    return [{ image: canvas, durationMs: 1000 }]
  }
  const frames: DecodedAnimationFrame[] = []
  let previous: (typeof info.frames)[number] | null = null
  for (const frame of info.frames) {
    if (previous?.disposeToBackground) context.clearRect(previous.x, previous.y, previous.width, previous.height)
    const bitmap = await createImageBitmap(new Blob([frame.still as BlobPart], { type: 'image/webp' }))
    if (!frame.blend) context.clearRect(frame.x, frame.y, frame.width, frame.height)
    context.drawImage(bitmap, frame.x, frame.y)
    bitmap.close()
    const copy = document.createElement('canvas')
    copy.width = info.width
    copy.height = info.height
    copy.getContext('2d')!.drawImage(canvas, 0, 0)
    frames.push({ image: copy, durationMs: frame.durationMs })
    previous = frame
  }
  return frames
}

/**
 * A square H.264 + AAC movie of a sticker on a white background, for the "Create sticker"
 * editor built into WhatsApp on the phone (it keeps the sound of a video).
 */
export async function exportStickerVideo(
  webp: Uint8Array,
  sound: Uint8Array | null,
  opus: OpusCodec,
  onProgress?: (fraction: number) => void,
): Promise<Blob> {
  const size = Limits.canvasSize
  const frames = await decodeAnimation(webp)
  const pcm = sound ? opus.decode(sound) : null
  const animationMs = frames.reduce((sum, frame) => sum + frame.durationMs, 0)
  const audioMs = pcm ? Math.round((pcm.length / Limits.sampleRate) * 1000) : 0
  const totalMs = Math.max(animationMs, audioMs, 500)

  if (!(await canEncodeVideo('avc', { width: size, height: size, bitrate: 2_500_000 }))) {
    throw new StickerError('Questo browser non sa creare video MP4. Usa Chrome, Edge o Safari aggiornati.')
  }
  const audioCodec = pcm
    ? (await canEncodeAudio('aac', { numberOfChannels: 1, sampleRate: Limits.sampleRate, bitrate: 128_000 }))
      ? 'aac'
      : (await canEncodeAudio('opus', { numberOfChannels: 1, sampleRate: Limits.sampleRate })) ? 'opus' : null
    : null
  if (pcm && !audioCodec) throw new StickerError('Questo browser non sa codificare l\'audio del video.')

  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const context = canvas.getContext('2d')!

  const target = new BufferTarget()
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target })
  const video = new CanvasSource(canvas, { codec: 'avc', bitrate: 2_500_000, keyFrameInterval: 1, latencyMode: 'quality' })
  output.addVideoTrack(video, { frameRate: 30 })
  let audio: AudioBufferSource | null = null
  if (pcm && audioCodec) {
    audio = new AudioBufferSource({ codec: audioCodec, bitrate: 128_000 })
    output.addAudioTrack(audio)
  }
  await output.start()

  try {
    let time = 0
    let index = 0
    while (time < totalMs) {
      const frame = frames[index % frames.length]
      const durationMs = Math.min(frame.durationMs, totalMs - time)
      context.fillStyle = '#FFFFFF'
      context.fillRect(0, 0, size, size)
      context.drawImage(frame.image, 0, 0)
      await video.add(time / 1000, durationMs / 1000)
      time += durationMs
      index++
      onProgress?.(Math.min(0.95, time / totalMs))
    }
    if (audio && pcm) {
      const buffer = new AudioBuffer({ length: Math.max(1, pcm.length), numberOfChannels: 1, sampleRate: Limits.sampleRate })
      buffer.copyToChannel(pcm as Float32Array<ArrayBuffer>, 0)
      await audio.add(buffer)
    }
    await output.finalize()
  } catch (error) {
    await output.cancel().catch(() => undefined)
    throw new StickerError(`Impossibile creare il video (${error instanceof Error ? error.message : String(error)}).`)
  }
  onProgress?.(1)
  if (!target.buffer) throw new StickerError('Impossibile creare il video.')
  return new Blob([target.buffer], { type: 'video/mp4' })
}
