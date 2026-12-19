import { Limits } from './limits.ts'
import type { AudioOptions } from './types.ts'

/** Normalises, limits and fades a clip (mono, 48 kHz) so it sits at the same level as other stickers. */
export function processAudio(input: Float32Array, options: AudioOptions): Float32Array {
  const samples = new Float32Array(input)
  if (samples.length === 0) return samples
  const rate = Limits.sampleRate

  let gainDB = options.gainDB
  if (options.normalize) {
    const loudness = integratedLoudness(samples, rate)
    if (loudness !== null) {
      // Never boost more than 24 dB: beyond that we would only amplify noise.
      gainDB += Math.min(24, Math.max(-30, options.targetLUFS - loudness))
    }
  }
  if (Math.abs(gainDB) > 0.01) {
    const gain = Math.pow(10, gainDB / 20)
    for (let i = 0; i < samples.length; i++) samples[i] *= gain
  }
  limit(samples, Math.pow(10, options.ceilingDB / 20), rate)
  applyFades(samples, options.fadeInMs, options.fadeOutMs, rate)
  return samples
}

/** Integrated loudness in LUFS (ITU-R BS.1770-4), or null for silence. Expects 48 kHz audio. */
export function integratedLoudness(samples: Float32Array, sampleRate: number): number | null {
  if (samples.length === 0) return null
  const weighted = biquad(
    biquad(Float64Array.from(samples), 1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585),
    1.0, -2.0, 1.0, -1.99004745483398, 0.99007225036621,
  )
  const prefix = new Float64Array(weighted.length + 1)
  for (let i = 0; i < weighted.length; i++) prefix[i + 1] = prefix[i] + weighted[i] * weighted[i]

  const block = Math.floor(0.4 * sampleRate)
  const step = Math.floor(0.1 * sampleRate)
  const energies: number[] = []
  if (weighted.length < block) {
    energies.push(prefix[weighted.length] / weighted.length)
  } else {
    for (let start = 0; start + block <= weighted.length; start += step) {
      energies.push((prefix[start + block] - prefix[start]) / block)
    }
  }
  const loudness = (energy: number) => -0.691 + 10 * Math.log10(energy)
  const absolute = energies.filter((e) => e > 0 && loudness(e) > -70)
  if (absolute.length === 0) return null
  const relative = loudness(absolute.reduce((a, b) => a + b, 0) / absolute.length) - 10
  const gated = absolute.filter((e) => loudness(e) > relative)
  if (gated.length === 0) return null
  return loudness(gated.reduce((a, b) => a + b, 0) / gated.length)
}

function biquad(input: Float64Array, b0: number, b1: number, b2: number, a1: number, a2: number): Float64Array {
  const output = new Float64Array(input.length)
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0
  for (let i = 0; i < input.length; i++) {
    const x0 = input[i]
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
    output[i] = y0
    x2 = x1; x1 = x0
    y2 = y1; y1 = y0
  }
  return output
}

/**
 * Look-ahead peak limiter: the gain reaches its target before each peak and recovers slowly,
 * so loud clips are tamed without audible distortion.
 */
export function limit(samples: Float32Array, ceiling: number, sampleRate: number): void {
  const count = samples.length
  if (count === 0 || ceiling <= 0) return
  const desired = new Float32Array(count).fill(1)
  let needed = false
  for (let i = 0; i < count; i++) {
    const magnitude = Math.abs(samples[i])
    if (magnitude > ceiling) {
      desired[i] = ceiling / magnitude
      needed = true
    }
  }
  if (!needed) return

  const lookahead = Math.max(1, Math.floor(0.005 * sampleRate))
  // minimum[i] = min(desired[i ... i + lookahead]) with a monotonic deque.
  const minimum = new Float32Array(count)
  const deque = new Int32Array(count)
  let head = 0
  let tail = 0
  for (let i = count - 1; i >= 0; i--) {
    while (tail > head && desired[deque[tail - 1]] >= desired[i]) tail--
    deque[tail++] = i
    while (deque[head] > i + lookahead) head++
    minimum[i] = desired[deque[head]]
  }

  const smoothed = new Float32Array(count)
  let windowSum = 0
  for (let i = 0; i < count; i++) {
    windowSum += minimum[i]
    if (i >= lookahead) windowSum -= minimum[i - lookahead]
    smoothed[i] = windowSum / Math.min(i + 1, lookahead)
  }

  const release = 1 - Math.exp(-1 / (0.08 * sampleRate))
  let gain = 1
  for (let i = 0; i < count; i++) {
    gain = Math.min(smoothed[i], gain + (1 - gain) * release)
    let value = samples[i] * gain
    if (value > ceiling) value = ceiling
    else if (value < -ceiling) value = -ceiling
    samples[i] = value
  }
}

export function applyFades(samples: Float32Array, fadeInMs: number, fadeOutMs: number, sampleRate: number): void {
  const count = samples.length
  const fadeIn = Math.min(Math.floor(count / 2), Math.floor((fadeInMs / 1000) * sampleRate))
  const fadeOut = Math.min(Math.floor(count / 2), Math.floor((fadeOutMs / 1000) * sampleRate))
  for (let i = 0; i < fadeIn; i++) samples[i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / fadeIn)
  for (let offset = 0; offset < fadeOut; offset++) {
    samples[count - 1 - offset] *= 0.5 - 0.5 * Math.cos((Math.PI * offset) / fadeOut)
  }
}

/** RMS level (0...1, normalised to the loudest point) around each time, for visuals that follow the sound. */
export function envelope(samples: Float32Array, times: number[], window = 0.06): number[] {
  if (samples.length === 0 || times.length === 0) return times.map(() => 0)
  const rate = Limits.sampleRate
  const half = Math.max(1, Math.floor((window * rate) / 2))
  const levels = times.map((time) => {
    const center = Math.floor(time * rate)
    const lower = Math.max(0, center - half)
    const upper = Math.min(samples.length, center + half)
    if (upper <= lower) return 0
    let sum = 0
    for (let i = lower; i < upper; i++) sum += samples[i] * samples[i]
    return Math.sqrt(sum / (upper - lower))
  })
  const max = Math.max(...levels)
  return max > 0.0001 ? levels.map((level) => Math.min(1, level / max)) : levels
}
