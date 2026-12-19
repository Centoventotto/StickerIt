import { StickerError } from './limits.ts'
import { type AnimationFrame, frameBitstream, muxAnimation } from './webp.ts'

/** A frame with straight (non-premultiplied) RGBA pixels, top row first. */
export interface RGBAFrame {
  pixels: Uint8ClampedArray<ArrayBuffer>
  width: number
  height: number
  durationMs: number
}

/** Encodes one still picture (or part of one) to a WebP file at a lossy quality. */
export interface StillEncoder {
  encode(pixels: Uint8ClampedArray<ArrayBuffer>, width: number, height: number, quality: number): Promise<Uint8Array>
}

export interface FittedAnimation {
  data: Uint8Array
  quality: number
  frameCount: number
}

/** libwebp's own tolerance for "unchanged" pixels in lossy animations. */
export function maxPixelDifference(quality: number): number {
  const value = Math.sqrt(Math.max(0, Math.min(100, quality)) / 100)
  return Math.round(31 * (1 - value) + value)
}

interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** The smallest even-aligned rectangle where `frame` visibly differs from `reference`. */
function changedRect(frame: Uint32Array, reference: Uint32Array, width: number, height: number, maxDiff: number): Rect | null {
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1
  const limit = maxDiff * 255
  for (let y = 0; y < height; y++) {
    const row = y * width
    for (let x = 0; x < width; x++) {
      const a = frame[row + x]
      const b = reference[row + x]
      if (a === b) continue
      const alphaA = a >>> 24
      const alphaB = b >>> 24
      let different = alphaA !== alphaB
      if (!different && alphaA !== 0) {
        different =
          Math.abs((a & 0xff) - (b & 0xff)) * alphaA > limit ||
          Math.abs(((a >>> 8) & 0xff) - ((b >>> 8) & 0xff)) * alphaA > limit ||
          Math.abs(((a >>> 16) & 0xff) - ((b >>> 16) & 0xff)) * alphaA > limit
      }
      if (different) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  if (maxX < 0) return null
  const x = minX - (minX % 2)
  const y = minY - (minY % 2)
  return { x, y, width: maxX - x + 1, height: maxY - y + 1 }
}

function crop(pixels: Uint8ClampedArray<ArrayBuffer>, width: number, rect: Rect): Uint8ClampedArray<ArrayBuffer> {
  if (rect.x === 0 && rect.y === 0 && rect.width === width && rect.height * width * 4 === pixels.length) {
    return pixels.slice()
  }
  const out = new Uint8ClampedArray(rect.width * rect.height * 4)
  for (let row = 0; row < rect.height; row++) {
    const start = ((rect.y + row) * width + rect.x) * 4
    out.set(pixels.subarray(start, start + rect.width * 4), row * rect.width * 4)
  }
  return out
}

function paste(target: Uint32Array, source: Uint32Array, width: number, rect: Rect) {
  for (let row = 0; row < rect.height; row++) {
    const start = (rect.y + row) * width + rect.x
    target.set(source.subarray(start, start + rect.width), start)
  }
}

const words = (pixels: Uint8ClampedArray) => new Uint32Array(pixels.buffer, pixels.byteOffset, pixels.length / 4)

/** Encodes an animation: each frame stores only the area that changed since the picture shown before it. */
export async function encodeAnimation(frames: RGBAFrame[], quality: number, encoder: StillEncoder): Promise<Uint8Array> {
  if (frames.length === 0) throw new StickerError('Nessun fotogramma da salvare.')
  const { width, height } = frames[0]
  const maxDiff = maxPixelDifference(quality)

  interface Plan {
    rect: Rect
    source: Uint8ClampedArray<ArrayBuffer>
    durationMs: number
  }
  const plans: Plan[] = [{ rect: { x: 0, y: 0, width, height }, source: frames[0].pixels, durationMs: frames[0].durationMs }]
  const reference = words(frames[0].pixels).slice()
  for (let index = 1; index < frames.length; index++) {
    const frame = frames[index]
    const rect = changedRect(words(frame.pixels), reference, width, height, maxDiff)
    if (!rect) {
      plans[plans.length - 1].durationMs += frame.durationMs
      continue
    }
    paste(reference, words(frame.pixels), width, rect)
    plans.push({ rect, source: frame.pixels, durationMs: frame.durationMs })
  }
  // WhatsApp wants a real animation: never collapse to a single frame.
  if (plans.length === 1 && frames.length > 1) {
    const last = frames[frames.length - 1]
    plans[0].durationMs -= last.durationMs
    plans.push({ rect: { x: 0, y: 0, width, height }, source: last.pixels, durationMs: last.durationMs })
  }

  const encoded = await Promise.all(
    plans.map((plan) => encoder.encode(crop(plan.source, width, plan.rect), plan.rect.width, plan.rect.height, quality)),
  )
  const animationFrames: AnimationFrame[] = plans.map((plan, index) => ({
    bitstream: frameBitstream(encoded[index]),
    x: plan.rect.x,
    y: plan.rect.y,
    width: plan.rect.width,
    height: plan.rect.height,
    durationMs: plan.durationMs,
    blend: false,
    disposeToBackground: false,
  }))
  return muxAnimation(width, height, animationFrames)
}

/** Fewer frames with the same total duration. */
export function decimate(frames: RGBAFrame[], ratio: number): RGBAFrame[] {
  const count = frames.length
  const target = Math.max(2, Math.round(count * ratio))
  if (target >= count) return frames
  const result: RGBAFrame[] = []
  for (let index = 0; index < target; index++) {
    const start = Math.floor((index * count) / target)
    const end = Math.floor(((index + 1) * count) / target)
    let durationMs = 0
    for (let i = start; i < end; i++) durationMs += frames[i].durationMs
    result.push({ ...frames[start], durationMs })
  }
  return result
}

/**
 * Encodes the animation as well as possible while staying under `maxBytes`: first lowers the
 * quality, then the frame rate (same steps as the iPhone app).
 */
export async function encodeAnimationFitting(
  frames: RGBAFrame[],
  maxBytes: number,
  initialQuality: number,
  encoder: StillEncoder,
  attempt?: (index: number) => void,
  signal?: AbortSignal,
): Promise<FittedAnimation> {
  let current = frames
  let quality = initialQuality
  let lastSize = 0
  for (let index = 0; index < 9; index++) {
    signal?.throwIfAborted()
    attempt?.(index)
    const data = await encodeAnimation(current, quality, encoder)
    lastSize = data.length
    if (data.length <= maxBytes) return { data, quality, frameCount: current.length }
    const overshoot = data.length / maxBytes
    if (quality > 42) {
      const step = overshoot > 2 ? 28 : overshoot > 1.4 ? 18 : 10
      quality = Math.max(42, quality - step)
    } else if (current.length > 4) {
      current = decimate(current, Math.max(0.5, Math.min(0.8, 1 / overshoot)))
      quality = 55
    } else if (quality > 20) {
      quality = Math.max(20, quality - 12)
    } else {
      break
    }
  }
  throw new StickerError(
    `Lo sticker pesa ${Math.round(lastSize / 1024)} KB anche alla qualità minima. Accorcia il tratto o usa meno movimento.`,
  )
}
