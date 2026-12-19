import { Limits, StickerError } from './limits.ts'
import { readOggOpus, writeOggOpus } from './ogg.ts'

/** The C functions exported by libopus compiled to WebAssembly (package @evan/opus). */
interface OpusExports {
  memory: WebAssembly.Memory
  malloc(size: number): number
  free(pointer: number): void
  opus_strerror(code: number): number
  opus_encoder_get_size(channels: number): number
  opus_encoder_init(encoder: number, sampleRate: number, channels: number, application: number): number
  opus_encode(encoder: number, pcm: number, frameSize: number, output: number, maxBytes: number): number
  opus_encoder_ctl_set(encoder: number, request: number, value: number): number
  opus_encoder_ctl_get(encoder: number, request: number): number
  opus_decoder_get_size(channels: number): number
  opus_decoder_init(decoder: number, sampleRate: number, channels: number): number
  opus_decode(decoder: number, data: number, length: number, pcm: number, frameSize: number, fec: number): number
  _initialize?: () => void
}

const OPUS_APPLICATION_AUDIO = 2049
const OPUS_SET_BITRATE = 4002
const OPUS_SET_VBR = 4006
const OPUS_SET_COMPLEXITY = 4010
const OPUS_SET_VBR_CONSTRAINT = 4020
const OPUS_SET_SIGNAL = 4024
const OPUS_GET_LOOKAHEAD = 4027
const OPUS_AUTO = -1000

/** 20 ms at 48 kHz. */
export const opusFrameSize = 960
const maxPacketBytes = 4000
const maxDecodedSamples = 5760

/** WebAssembly SIMD probe used by @evan/opus to pick its faster build. */
export const simdProbe = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 10, 9, 1, 7, 0, 65, 0, 253, 15, 26, 11)

/** Encodes and decodes sticker sounds with libopus, with the same settings as the iPhone app. */
export class OpusCodec {
  readonly wasm: OpusExports

  constructor(wasm: OpusExports) {
    this.wasm = wasm
  }

  static async instantiate(bytes: BufferSource): Promise<OpusCodec> {
    const { instance } = await WebAssembly.instantiate(bytes, {
      wasi_snapshot_preview1: {
        fd_seek: () => 0,
        fd_write: () => 0,
        fd_close: () => 0,
        proc_exit: () => undefined,
      },
      env: { emscripten_notify_memory_growth: () => undefined },
    })
    const wasm = instance.exports as unknown as OpusExports
    wasm._initialize?.()
    return new OpusCodec(wasm)
  }

  private errorText(code: number): string {
    try {
      const bytes = new Uint8Array(this.wasm.memory.buffer)
      let end = this.wasm.opus_strerror(code)
      const start = end
      while (end < bytes.length && bytes[end] !== 0) end++
      return new TextDecoder().decode(bytes.subarray(start, end))
    } catch {
      return String(code)
    }
  }

  private check(code: number, what: string): number {
    if (code < 0) throw new StickerError(`La codifica del suono non è riuscita (${what}: ${this.errorText(code)}).`)
    return code
  }

  /** Mono 48 kHz samples to an Ogg Opus file that WhatsApp accepts. */
  encode(samples: Float32Array, bitrate = 48_000): Uint8Array {
    const sampleCount = samples.length
    if (sampleCount === 0) throw new StickerError('Il tratto selezionato non contiene audio.')
    const wasm = this.wasm
    const encoder = wasm.malloc(wasm.opus_encoder_get_size(1))
    const pcm = wasm.malloc(opusFrameSize * 2)
    const output = wasm.malloc(maxPacketBytes)
    try {
      this.check(wasm.opus_encoder_init(encoder, Limits.sampleRate, 1, OPUS_APPLICATION_AUDIO), 'init')
      this.check(wasm.opus_encoder_ctl_set(encoder, OPUS_SET_BITRATE, bitrate), 'bitrate')
      this.check(wasm.opus_encoder_ctl_set(encoder, OPUS_SET_VBR, 1), 'vbr')
      this.check(wasm.opus_encoder_ctl_set(encoder, OPUS_SET_VBR_CONSTRAINT, 0), 'vbr')
      this.check(wasm.opus_encoder_ctl_set(encoder, OPUS_SET_COMPLEXITY, 10), 'complexity')
      this.check(wasm.opus_encoder_ctl_set(encoder, OPUS_SET_SIGNAL, OPUS_AUTO), 'signal')
      const preSkip = Math.max(0, wasm.opus_encoder_ctl_get(encoder, OPUS_GET_LOOKAHEAD))

      // Feed enough samples (pre-skip included) for the decoder to output the whole clip.
      const total = Math.ceil((sampleCount + preSkip) / opusFrameSize) * opusFrameSize
      const frame = new Int16Array(opusFrameSize)
      const packets: Uint8Array[] = []
      for (let offset = 0; offset < total; offset += opusFrameSize) {
        for (let i = 0; i < opusFrameSize; i++) {
          const index = offset + i
          const value = index < sampleCount ? samples[index] : 0
          frame[i] = Math.max(-32768, Math.min(32767, Math.round(value * 32767)))
        }
        new Int16Array(wasm.memory.buffer, pcm, opusFrameSize).set(frame)
        const length = this.check(wasm.opus_encode(encoder, pcm, opusFrameSize, output, maxPacketBytes), 'encode')
        packets.push(new Uint8Array(wasm.memory.buffer, output, length).slice())
      }
      return writeOggOpus(packets, opusFrameSize, sampleCount, preSkip)
    } finally {
      wasm.free(output)
      wasm.free(pcm)
      wasm.free(encoder)
    }
  }

  /** An Ogg Opus file to mono 48 kHz samples, honouring pre-skip and end trimming. */
  decode(data: Uint8Array): Float32Array {
    const parsed = readOggOpus(data)
    const channels = parsed.channels === 2 ? 2 : 1
    const wasm = this.wasm
    const decoder = wasm.malloc(wasm.opus_decoder_get_size(channels))
    const largest = parsed.packets.reduce((max, packet) => Math.max(max, packet.length), 1)
    const input = wasm.malloc(largest)
    const pcm = wasm.malloc(maxDecodedSamples * channels * 2)
    const chunks: Float32Array[] = []
    let decodedLength = 0
    try {
      this.check(wasm.opus_decoder_init(decoder, Limits.sampleRate, channels), 'init')
      for (const packet of parsed.packets) {
        new Uint8Array(wasm.memory.buffer, input, packet.length).set(packet)
        const count = this.check(wasm.opus_decode(decoder, input, packet.length, pcm, maxDecodedSamples, 0), 'decode')
        const interleaved = new Int16Array(wasm.memory.buffer, pcm, count * channels)
        const mono = new Float32Array(count)
        for (let i = 0; i < count; i++) {
          mono[i] = channels === 2
            ? (interleaved[2 * i] + interleaved[2 * i + 1]) / 65536
            : interleaved[i] / 32768
        }
        chunks.push(mono)
        decodedLength += count
      }
    } finally {
      wasm.free(pcm)
      wasm.free(input)
      wasm.free(decoder)
    }

    const all = new Float32Array(decodedLength)
    let offset = 0
    for (const chunk of chunks) {
      all.set(chunk, offset)
      offset += chunk.length
    }
    const start = Math.min(parsed.preSkip, all.length)
    let end = all.length
    if (parsed.finalGranule !== null) {
      end = Math.min(end, Math.max(start, Number(parsed.finalGranule)))
    }
    return all.slice(start, end)
  }
}
