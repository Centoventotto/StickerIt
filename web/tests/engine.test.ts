// Engine tests that run in Node (node --test tests/): sound, loudness, Ogg, WebP animation.
// Files are written to STICKERIT_OUTPUT (if set) for checks with independent decoders.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { test } from 'node:test'

import { encodeAnimationFitting, type RGBAFrame, type StillEncoder } from '../src/engine/animation.ts'
import { Limits } from '../src/engine/limits.ts'
import { integratedLoudness, processAudio } from '../src/engine/loudness.ts'
import { oggChecksum, readOggOpus } from '../src/engine/ogg.ts'
import { OpusCodec } from '../src/engine/opus-core.ts'
import { resample } from '../src/engine/resample.ts'
import { validateSound } from '../src/engine/sound.ts'
import { defaultAudioOptions } from '../src/engine/types.ts'
import { validateAnimatedSticker, webpInfo } from '../src/engine/webp.ts'

const require = createRequire(import.meta.url)
const output = process.env.STICKERIT_OUTPUT
if (output) mkdirSync(output, { recursive: true })
const save = (name: string, data: Uint8Array) => {
  if (output) writeFileSync(join(output, name), data)
}

const rate = Limits.sampleRate

function tone(seconds: number, frequency: number, amplitude: number, sampleRate = rate): Float32Array {
  const samples = new Float32Array(Math.round(seconds * sampleRate))
  for (let i = 0; i < samples.length; i++) samples[i] = amplitude * Math.sin((2 * Math.PI * frequency * i) / sampleRate)
  return samples
}

async function opus(): Promise<OpusCodec> {
  const bytes = readFileSync(require.resolve('@evan/opus/wasm/opus.wasm'))
  return OpusCodec.instantiate(bytes)
}

test('loudness of the BS.1770 reference sine', () => {
  // A 1 kHz sine at 0.1 (-20 dBFS) measures -23 LUFS in mono.
  const loudness = integratedLoudness(tone(5, 1000, 0.1), rate)
  assert.ok(loudness !== null && Math.abs(loudness + 23.01) < 0.15, `measured ${loudness}`)
  assert.equal(integratedLoudness(new Float32Array(rate), rate), null)
})

test('normalisation reaches -16 LUFS and the limiter holds the ceiling', () => {
  const quiet = processAudio(tone(3, 440, 0.05), defaultAudioOptions())
  const loudness = integratedLoudness(quiet, rate)!
  assert.ok(Math.abs(loudness + 16) < 0.6, `measured ${loudness}`)

  const loud = processAudio(tone(3, 220, 0.99), { ...defaultAudioOptions(), gainDB: 12 })
  const ceiling = Math.pow(10, -1 / 20)
  const peak = loud.reduce((max, value) => Math.max(max, Math.abs(value)), 0)
  assert.ok(peak <= ceiling + 1e-6, `peak ${peak}`)
})

test('resampling keeps pitch and level', () => {
  const input = tone(1, 1000, 0.5, 44_100)
  const out = resample(input, 44_100, rate)
  assert.equal(out.length, rate)
  let crossings = 0
  for (let i = 1; i < out.length; i++) if (out[i - 1] < 0 && out[i] >= 0) crossings++
  assert.ok(Math.abs(crossings - 1000) <= 1, `crossings ${crossings}`)
  const peak = out.subarray(1000, out.length - 1000).reduce((max, value) => Math.max(max, Math.abs(value)), 0)
  assert.ok(Math.abs(peak - 0.5) < 0.01, `peak ${peak}`)
})

test('Ogg Opus file follows WhatsApp rules and decodes back', async () => {
  const codec = await opus()
  const clip = processAudio(tone(2.5, 440, 0.3), defaultAudioOptions())
  const file = codec.encode(clip)
  save('tone.opus', file)

  assert.ok(file.length < Limits.recommendedSoundBytes, `${file.length} bytes`)
  const durationMs = validateSound(file)
  assert.ok(Math.abs(durationMs - 2500) < 1, `duration ${durationMs}`)

  const parsed = readOggOpus(file)
  assert.equal(parsed.channels, 1)
  assert.ok(parsed.preSkip > 0)
  assert.equal(parsed.pages[0].flags, 0x02)
  assert.equal(parsed.pages[parsed.pages.length - 1].flags, 0x04)
  parsed.pages.forEach((page, index) => {
    assert.equal(page.sequence, index)
    assert.ok(page.checksumValid)
  })
  // Granules grow by 960 per packet, without gaps, up to pre-skip + samples on the last page.
  let packets = 0
  for (const page of parsed.pages.slice(2, -1)) {
    packets += page.completedPackets
    assert.equal(Number(page.granule), packets * 960)
  }
  assert.equal(Number(parsed.finalGranule), parsed.preSkip + clip.length)

  const decoded = codec.decode(file)
  assert.equal(decoded.length, clip.length)
  let error = 0
  let energy = 0
  for (let i = 2000; i < clip.length - 2000; i++) {
    error += (decoded[i] - clip[i]) ** 2
    energy += clip[i] ** 2
  }
  assert.ok(10 * Math.log10(energy / error) > 12, 'decoded sound too different')
})

test('CRC matches the Ogg reference value', () => {
  // CRC-32 (poly 0x04C11DB7, no reflection, zero init) of "123456789" is 0x89A1897F.
  assert.equal(oggChecksum(new TextEncoder().encode('123456789')), 0x89a1897f)
})

test('10 second clip stays within limits', async () => {
  const codec = await opus()
  const noise = new Float32Array(10 * rate)
  for (let i = 0; i < noise.length; i++) noise[i] = (Math.random() * 2 - 1) * 0.4
  const file = codec.encode(processAudio(noise, defaultAudioOptions()))
  assert.ok(file.length <= Limits.maxSoundBytes)
  assert.ok(validateSound(file) <= 10_000)
})

async function webpEncoder(): Promise<StillEncoder> {
  const encodeModule = await import('@jsquash/webp/encode.js')
  const { simd } = await import('wasm-feature-detect')
  const useSimd = await simd()
  const wasm = readFileSync(require.resolve(`@jsquash/webp/codec/enc/${useSimd ? 'webp_enc_simd' : 'webp_enc'}.wasm`))
  await encodeModule.init(new WebAssembly.Module(wasm) as never)
  return {
    async encode(pixels, width, height, quality) {
      const result = await encodeModule.default({ data: pixels, width, height } as ImageData, { quality, method: 4 })
      return new Uint8Array(result)
    },
  }
}

/** A coral disc moving on a transparent canvas, with a static white square behind it. */
function movingFrames(count: number, durationMs: number): RGBAFrame[] {
  const size = 512
  return Array.from({ length: count }, (_, index) => {
    const pixels = new Uint8ClampedArray(size * size * 4)
    const cx = 128 + (256 * index) / count
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const offset = (y * size + x) * 4
        if (x > 60 && x < 452 && y > 300 && y < 452) {
          pixels.set([255, 255, 255, 255], offset)
        }
        const distance = Math.hypot(x - cx, y - 200)
        if (distance < 90) pixels.set([240, 78, 55, 255], offset)
      }
    }
    return { pixels, width: size, height: size, durationMs }
  })
}

test('animated WebP fits WhatsApp limits', async () => {
  const encoder = await webpEncoder()
  const frames = movingFrames(30, 67)
  const fitted = await encodeAnimationFitting(frames, Limits.targetAnimatedStickerBytes, 78, encoder)
  save('moving.webp', fitted.data)
  const info = validateAnimatedSticker(fitted.data)
  assert.equal(info.width, 512)
  assert.equal(info.height, 512)
  assert.ok(info.hasAlpha)
  assert.equal(info.loopCount, 0)
  assert.equal(info.totalDurationMs, 30 * 67)
  // Only the moving disc is stored after the first frame.
  assert.ok(info.frames.slice(1).every((frame) => frame.height < 512), 'sub-frames expected')
})

test('static picture keeps two frames and the full duration', async () => {
  const encoder = await webpEncoder()
  const still = movingFrames(1, 100)[0]
  const frames = Array.from({ length: 20 }, () => ({ ...still, pixels: still.pixels.slice() }))
  const fitted = await encodeAnimationFitting(frames, Limits.targetAnimatedStickerBytes, 78, encoder)
  const info = webpInfo(fitted.data)
  assert.equal(info.frames.length, 2)
  assert.equal(info.totalDurationMs, 2000)
  validateAnimatedSticker(fitted.data)
})
