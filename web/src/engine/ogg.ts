import { StickerError } from './limits.ts'

const crcTable = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let remainder = i << 24
    for (let bit = 0; bit < 8; bit++) {
      remainder = remainder & 0x80000000 ? (remainder << 1) ^ 0x04c11db7 : remainder << 1
    }
    table[i] = remainder >>> 0
  }
  return table
})()

export function oggChecksum(bytes: Uint8Array): number {
  let crc = 0
  for (let i = 0; i < bytes.length; i++) {
    crc = ((crc << 8) ^ crcTable[((crc >>> 24) & 0xff) ^ bytes[i]]) >>> 0
  }
  return crc >>> 0
}

class ByteWriter {
  private chunks: Uint8Array[] = []
  length = 0

  push(bytes: Uint8Array) {
    this.chunks.push(bytes)
    this.length += bytes.length
  }

  result(): Uint8Array {
    const out = new Uint8Array(this.length)
    let offset = 0
    for (const chunk of this.chunks) {
      out.set(chunk, offset)
      offset += chunk.length
    }
    return out
  }
}

const ascii = (text: string) => new TextEncoder().encode(text)

export function opusHead(preSkip: number): Uint8Array {
  const head = new Uint8Array(19)
  head.set(ascii('OpusHead'), 0)
  const view = new DataView(head.buffer)
  head[8] = 1 // version
  head[9] = 1 // mono
  view.setUint16(10, Math.min(0xffff, preSkip), true)
  view.setUint32(12, 48_000, true)
  view.setInt16(16, 0, true)
  head[18] = 0 // channel mapping family
  return head
}

export function opusTags(vendorName = 'StickerIt (libopus)'): Uint8Array {
  const vendor = ascii(vendorName)
  const tags = new Uint8Array(8 + 4 + vendor.length + 4)
  tags.set(ascii('OpusTags'), 0)
  const view = new DataView(tags.buffer)
  view.setUint32(8, vendor.length, true)
  tags.set(vendor, 12)
  view.setUint32(12 + vendor.length, 0, true)
  return tags
}

/**
 * Wraps Opus packets in an Ogg stream with contiguous granule positions (no timestamp gaps)
 * and an end-trimmed last page, like ffmpeg's Ogg muxer.
 */
export function writeOggOpus(packets: Uint8Array[], samplesPerPacket: number, sampleCount: number, preSkip: number): Uint8Array {
  const out = new ByteWriter()
  const serial = (Math.random() * 0xfffffffe + 1) >>> 0
  let sequence = 0

  const writePage = (pagePackets: Uint8Array[], granule: bigint, flags: number) => {
    const lacing: number[] = []
    let bodyLength = 0
    for (const packet of pagePackets) {
      let remaining = packet.length
      while (remaining >= 255) {
        lacing.push(255)
        remaining -= 255
      }
      lacing.push(remaining)
      bodyLength += packet.length
    }
    const page = new Uint8Array(27 + lacing.length + bodyLength)
    const view = new DataView(page.buffer)
    page.set(ascii('OggS'), 0)
    page[4] = 0
    page[5] = flags
    view.setBigUint64(6, granule, true)
    view.setUint32(14, serial, true)
    view.setUint32(18, sequence, true)
    view.setUint32(22, 0, true)
    page[26] = lacing.length
    page.set(lacing, 27)
    let offset = 27 + lacing.length
    for (const packet of pagePackets) {
      page.set(packet, offset)
      offset += packet.length
    }
    view.setUint32(22, oggChecksum(page), true)
    out.push(page)
    sequence++
  }

  writePage([opusHead(preSkip)], 0n, 0x02)
  writePage([opusTags()], 0n, 0x00)

  let page: Uint8Array[] = []
  let lacing = 0
  let granule = 0n
  for (const packet of packets) {
    const segments = Math.floor(packet.length / 255) + 1
    // About one second of audio per page, and never more than 255 lacing values.
    if (page.length > 0 && (lacing + segments > 255 || page.length >= 50)) {
      writePage(page, granule, 0x00)
      page = []
      lacing = 0
    }
    page.push(packet)
    lacing += segments
    granule += BigInt(samplesPerPacket)
  }
  const end = BigInt(preSkip + sampleCount)
  writePage(page, granule < end ? granule : end, 0x04)
  return out.result()
}

export interface OggPage {
  flags: number
  granule: bigint
  sequence: number
  checksumValid: boolean
  completedPackets: number
}

export interface ParsedOggOpus {
  preSkip: number
  channels: number
  packets: Uint8Array[]
  pages: OggPage[]
  finalGranule: bigint | null
}

export function readOggOpus(data: Uint8Array): ParsedOggOpus {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  let offset = 0
  const pages: OggPage[] = []
  const packets: Uint8Array[] = []
  let pending: number[] = []
  let headers = 0
  let preSkip = 0
  let channels = 1

  while (offset + 27 <= data.length) {
    if (data[offset] !== 0x4f || data[offset + 1] !== 0x67 || data[offset + 2] !== 0x67 || data[offset + 3] !== 0x53) {
      throw new StickerError('Il suono non è un file Ogg valido.')
    }
    const flags = data[offset + 5]
    const granule = view.getBigUint64(offset + 6, true)
    const sequence = view.getUint32(offset + 18, true)
    const stored = view.getUint32(offset + 22, true)
    const segmentCount = data[offset + 26]
    const tableStart = offset + 27
    if (tableStart + segmentCount > data.length) throw new StickerError('Il file audio è troncato.')
    const lacing = data.subarray(tableStart, tableStart + segmentCount)
    const bodyStart = tableStart + segmentCount
    let bodyLength = 0
    for (const value of lacing) bodyLength += value
    if (bodyStart + bodyLength > data.length) throw new StickerError('Il file audio è troncato.')

    const pageBytes = data.slice(offset, bodyStart + bodyLength)
    pageBytes[22] = pageBytes[23] = pageBytes[24] = pageBytes[25] = 0
    const checksumValid = oggChecksum(pageBytes) === stored

    let cursor = bodyStart
    let completed = 0
    for (const value of lacing) {
      for (let i = 0; i < value; i++) pending.push(data[cursor + i])
      cursor += value
      if (value < 255) {
        if (headers === 0) {
          const head = Uint8Array.from(pending)
          if (head.length < 19 || new TextDecoder().decode(head.subarray(0, 8)) !== 'OpusHead') {
            throw new StickerError('Manca l\'intestazione OpusHead.')
          }
          channels = head[9]
          preSkip = head[10] | (head[11] << 8)
          headers = 1
        } else if (headers === 1) {
          headers = 2
        } else {
          packets.push(Uint8Array.from(pending))
          completed++
        }
        pending = []
      }
    }
    pages.push({ flags, granule, sequence, checksumValid, completedPackets: completed })
    offset = bodyStart + bodyLength
  }
  if (headers !== 2) throw new StickerError('Le intestazioni Opus sono incomplete.')
  return { preSkip, channels, packets, pages, finalGranule: pages.length ? pages[pages.length - 1].granule : null }
}

/** Duration in milliseconds as WhatsApp computes it: last granule minus pre-skip, at 48 kHz. */
export function oggOpusDurationMs(data: Uint8Array): number | null {
  try {
    const parsed = readOggOpus(data)
    if (parsed.finalGranule === null) return null
    const samples = Number(parsed.finalGranule) - parsed.preSkip
    return samples > 0 ? (samples * 1000) / 48_000 : null
  } catch {
    return null
  }
}
