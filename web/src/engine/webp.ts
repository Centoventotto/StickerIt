import { Limits, StickerError } from './limits.ts'

/**
 * WebP container tools: splits still WebP files made by libwebp, assembles them into an
 * animation (VP8X + ANIM + ANMF) and reads animations back for checks and video export.
 */

export interface RiffChunk {
  fourcc: string
  /** Payload, without the 8-byte header and the padding byte. */
  data: Uint8Array
}

const fourccOf = (bytes: Uint8Array, offset: number) =>
  String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3])

const readUint24 = (bytes: Uint8Array, offset: number) => bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16)

function writeUint24(bytes: Uint8Array, offset: number, value: number) {
  bytes[offset] = value & 0xff
  bytes[offset + 1] = (value >> 8) & 0xff
  bytes[offset + 2] = (value >> 16) & 0xff
}

function writeUint32(bytes: Uint8Array, offset: number, value: number) {
  bytes[offset] = value & 0xff
  bytes[offset + 1] = (value >>> 8) & 0xff
  bytes[offset + 2] = (value >>> 16) & 0xff
  bytes[offset + 3] = (value >>> 24) & 0xff
}

const readUint32 = (bytes: Uint8Array, offset: number) =>
  (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0

/** Splits a run of RIFF chunks (the body of a WebP file or of an ANMF chunk). */
export function parseChunks(bytes: Uint8Array, start = 0, end = bytes.length): RiffChunk[] {
  const chunks: RiffChunk[] = []
  let offset = start
  while (offset + 8 <= end) {
    const fourcc = fourccOf(bytes, offset)
    const size = readUint32(bytes, offset + 4)
    const dataStart = offset + 8
    if (dataStart + size > end) throw new StickerError('Il file WebP è troncato.')
    chunks.push({ fourcc, data: bytes.subarray(dataStart, dataStart + size) })
    offset = dataStart + size + (size & 1)
  }
  return chunks
}

export function parseWebP(bytes: Uint8Array): RiffChunk[] {
  if (bytes.length < 12 || fourccOf(bytes, 0) !== 'RIFF' || fourccOf(bytes, 8) !== 'WEBP') {
    throw new StickerError('Il file non è un\'immagine WebP.')
  }
  const declared = readUint32(bytes, 4) + 8
  return parseChunks(bytes, 12, Math.min(bytes.length, declared))
}

function chunkBytes(fourcc: string, data: Uint8Array): Uint8Array {
  const padded = data.length + (data.length & 1)
  const out = new Uint8Array(8 + padded)
  for (let i = 0; i < 4; i++) out[i] = fourcc.charCodeAt(i)
  writeUint32(out, 4, data.length)
  out.set(data, 8)
  return out
}

function concat(parts: Uint8Array[]): Uint8Array {
  const length = parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Uint8Array(length)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

/** The image chunks of a still frame, ready to go inside an ANMF chunk. */
export interface FrameBitstream {
  /** ALPH chunk payload, when the frame has transparency. */
  alpha: Uint8Array | null
  /** VP8 (lossy) or VP8L (lossless) payload. */
  image: Uint8Array
  lossless: boolean
}

/** Takes the bitstream out of a still WebP file produced by libwebp. */
export function frameBitstream(stillWebP: Uint8Array): FrameBitstream {
  const chunks = parseWebP(stillWebP)
  let alpha: Uint8Array | null = null
  for (const chunk of chunks) {
    if (chunk.fourcc === 'ALPH') alpha = chunk.data
    if (chunk.fourcc === 'VP8 ') return { alpha, image: chunk.data, lossless: false }
    if (chunk.fourcc === 'VP8L') return { alpha: null, image: chunk.data, lossless: true }
  }
  throw new StickerError('Il fotogramma WebP non contiene immagini.')
}

export interface AnimationFrame {
  bitstream: FrameBitstream
  /** Position of the frame on the canvas; must be even. */
  x: number
  y: number
  width: number
  height: number
  durationMs: number
  /** false: the frame replaces the pixels under it (alpha included). */
  blend: boolean
  disposeToBackground: boolean
}

export function muxAnimation(canvasWidth: number, canvasHeight: number, frames: AnimationFrame[], loopCount = 0): Uint8Array {
  if (frames.length === 0) throw new StickerError('Nessun fotogramma da salvare.')
  const hasAlpha = frames.some((frame) => frame.bitstream.alpha !== null || frame.bitstream.lossless)

  const vp8x = new Uint8Array(10)
  vp8x[0] = 0x02 | (hasAlpha ? 0x10 : 0)
  writeUint24(vp8x, 4, canvasWidth - 1)
  writeUint24(vp8x, 7, canvasHeight - 1)

  // Transparent background, endless loop.
  const anim = new Uint8Array(6)
  anim[4] = loopCount & 0xff
  anim[5] = (loopCount >> 8) & 0xff

  const parts: Uint8Array[] = [chunkBytes('VP8X', vp8x), chunkBytes('ANIM', anim)]
  for (const frame of frames) {
    if (frame.x % 2 !== 0 || frame.y % 2 !== 0) throw new StickerError('Posizione del fotogramma non valida.')
    const header = new Uint8Array(16)
    writeUint24(header, 0, frame.x / 2)
    writeUint24(header, 3, frame.y / 2)
    writeUint24(header, 6, frame.width - 1)
    writeUint24(header, 9, frame.height - 1)
    writeUint24(header, 12, Math.max(0, Math.min(0xffffff, Math.round(frame.durationMs))))
    header[15] = (frame.blend ? 0 : 0x02) | (frame.disposeToBackground ? 0x01 : 0)
    const body: Uint8Array[] = [header]
    if (frame.bitstream.lossless) {
      body.push(chunkBytes('VP8L', frame.bitstream.image))
    } else {
      if (frame.bitstream.alpha) body.push(chunkBytes('ALPH', frame.bitstream.alpha))
      body.push(chunkBytes('VP8 ', frame.bitstream.image))
    }
    parts.push(chunkBytes('ANMF', concat(body)))
  }

  const body = concat(parts)
  const file = new Uint8Array(12 + body.length)
  file.set([0x52, 0x49, 0x46, 0x46], 0)
  writeUint32(file, 4, 4 + body.length)
  file.set([0x57, 0x45, 0x42, 0x50], 8)
  file.set(body, 12)
  return file
}

export interface AnimationFrameInfo {
  x: number
  y: number
  width: number
  height: number
  durationMs: number
  blend: boolean
  disposeToBackground: boolean
  /** A still WebP file with just this frame, decodable by any browser. */
  still: Uint8Array
}

export interface WebPInfo {
  width: number
  height: number
  animated: boolean
  hasAlpha: boolean
  loopCount: number
  frames: AnimationFrameInfo[]
  totalDurationMs: number
  minFrameDurationMs: number
}

/** Wraps frame chunks into a standalone still WebP. */
function stillFile(width: number, height: number, chunks: RiffChunk[]): Uint8Array {
  const image = chunks.find((chunk) => chunk.fourcc === 'VP8 ' || chunk.fourcc === 'VP8L')
  if (!image) throw new StickerError('Fotogramma WebP senza immagine.')
  const alpha = chunks.find((chunk) => chunk.fourcc === 'ALPH')
  const parts: Uint8Array[] = []
  if (alpha && image.fourcc === 'VP8 ') {
    const vp8x = new Uint8Array(10)
    vp8x[0] = 0x10
    writeUint24(vp8x, 4, width - 1)
    writeUint24(vp8x, 7, height - 1)
    parts.push(chunkBytes('VP8X', vp8x), chunkBytes('ALPH', alpha.data))
  }
  parts.push(chunkBytes(image.fourcc, image.data))
  const body = concat(parts)
  const file = new Uint8Array(12 + body.length)
  file.set([0x52, 0x49, 0x46, 0x46], 0)
  writeUint32(file, 4, 4 + body.length)
  file.set([0x57, 0x45, 0x42, 0x50], 8)
  file.set(body, 12)
  return file
}

/** Size of a still VP8 / VP8L bitstream. */
function bitstreamSize(chunk: RiffChunk): { width: number; height: number } | null {
  const data = chunk.data
  if (chunk.fourcc === 'VP8 ' && data.length >= 10) {
    return { width: (data[6] | (data[7] << 8)) & 0x3fff, height: (data[8] | (data[9] << 8)) & 0x3fff }
  }
  if (chunk.fourcc === 'VP8L' && data.length >= 5) {
    const bits = readUint32(data, 1)
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }
  }
  return null
}

export function webpInfo(bytes: Uint8Array): WebPInfo {
  const chunks = parseWebP(bytes)
  const vp8x = chunks.find((chunk) => chunk.fourcc === 'VP8X')
  if (!vp8x) {
    const image = chunks.find((chunk) => chunk.fourcc === 'VP8 ' || chunk.fourcc === 'VP8L')
    const size = image ? bitstreamSize(image) : null
    if (!image || !size) throw new StickerError('Il file WebP non contiene immagini.')
    return {
      width: size.width,
      height: size.height,
      animated: false,
      hasAlpha: image.fourcc === 'VP8L',
      loopCount: 0,
      frames: [],
      totalDurationMs: 0,
      minFrameDurationMs: 0,
    }
  }
  if (vp8x.data.length < 10) throw new StickerError('Intestazione WebP non valida.')
  const flags = vp8x.data[0]
  const width = readUint24(vp8x.data, 4) + 1
  const height = readUint24(vp8x.data, 7) + 1
  const anim = chunks.find((chunk) => chunk.fourcc === 'ANIM')
  const loopCount = anim && anim.data.length >= 6 ? anim.data[4] | (anim.data[5] << 8) : 0

  const frames: AnimationFrameInfo[] = []
  for (const chunk of chunks) {
    if (chunk.fourcc !== 'ANMF') continue
    const data = chunk.data
    if (data.length < 16) throw new StickerError('Fotogramma WebP non valido.')
    const frameWidth = readUint24(data, 6) + 1
    const frameHeight = readUint24(data, 9) + 1
    const inner = parseChunks(data, 16)
    frames.push({
      x: readUint24(data, 0) * 2,
      y: readUint24(data, 3) * 2,
      width: frameWidth,
      height: frameHeight,
      durationMs: readUint24(data, 12),
      blend: (data[15] & 0x02) === 0,
      disposeToBackground: (data[15] & 0x01) !== 0,
      still: stillFile(frameWidth, frameHeight, inner),
    })
  }
  const durations = frames.map((frame) => frame.durationMs)
  return {
    width,
    height,
    animated: (flags & 0x02) !== 0 && frames.length > 0,
    hasAlpha: (flags & 0x10) !== 0,
    loopCount,
    frames,
    totalDurationMs: durations.reduce((sum, value) => sum + value, 0),
    minFrameDurationMs: durations.length ? Math.min(...durations) : 0,
  }
}

/** The checks WhatsApp runs on animated stickers: one failure rejects the whole pack. */
export function validateAnimatedSticker(bytes: Uint8Array): WebPInfo {
  if (bytes.length === 0) throw new StickerError('L\'immagine non rispetta i requisiti di WhatsApp (file vuoto).')
  if (bytes.length > Limits.maxAnimatedStickerBytes) {
    throw new StickerError(`Lo sticker pesa ${Math.round(bytes.length / 1024)} KB, oltre il limite di 500 KB di WhatsApp.`)
  }
  const info = webpInfo(bytes)
  const fail = (detail: string) => new StickerError(`L'immagine non rispetta i requisiti di WhatsApp (${detail}).`)
  if (info.width !== Limits.canvasSize || info.height !== Limits.canvasSize) {
    throw fail(`dimensioni ${info.width}x${info.height}, servono 512x512`)
  }
  if (!info.animated) throw fail('non è animato')
  if (info.minFrameDurationMs < Limits.minFrameDurationMs) throw fail('fotogrammi troppo brevi')
  if (info.totalDurationMs > Limits.maxAnimationDurationMs) throw fail('animazione oltre 10 secondi')
  for (const frame of info.frames) {
    if (frame.x + frame.width > info.width || frame.y + frame.height > info.height) throw fail('fotogramma fuori dai bordi')
  }
  return info
}
