const zeroCrossings = 16
const tableResolution = 512

const kernelCache = new Map<number, Float32Array>()

/** Blackman-windowed sinc, sampled finely so the inner loop only interpolates a table. */
function kernelTable(cutoff: number): Float32Array {
  const key = Math.round(cutoff * 1e6)
  const cached = kernelCache.get(key)
  if (cached) return cached
  const halfWidth = zeroCrossings / cutoff
  const size = Math.ceil(halfWidth * tableResolution) + 2
  const table = new Float32Array(size)
  for (let i = 0; i < size; i++) {
    const x = i / tableResolution
    if (x > halfWidth) break
    const t = x / halfWidth
    const window = 0.42 + 0.5 * Math.cos(Math.PI * t) + 0.08 * Math.cos(2 * Math.PI * t)
    const argument = Math.PI * x * cutoff
    const sinc = argument === 0 ? 1 : Math.sin(argument) / argument
    table[i] = cutoff * sinc * window
  }
  kernelCache.set(key, table)
  return table
}

/** Band-limited resampling of mono audio, the same in every browser. */
export function resample(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate || input.length === 0) return input.slice()
  const ratio = toRate / fromRate
  const outputLength = Math.max(1, Math.round(input.length * ratio))
  const output = new Float32Array(outputLength)
  const cutoff = Math.min(1, ratio) * 0.97
  const halfWidth = zeroCrossings / cutoff
  const table = kernelTable(cutoff)
  const last = input.length - 1

  for (let i = 0; i < outputLength; i++) {
    const center = i / ratio
    const first = Math.max(0, Math.ceil(center - halfWidth))
    const end = Math.min(last, Math.floor(center + halfWidth))
    let sum = 0
    let weights = 0
    for (let j = first; j <= end; j++) {
      const position = Math.abs(j - center) * tableResolution
      const index = position | 0
      const fraction = position - index
      const weight = table[index] + (table[index + 1] - table[index]) * fraction
      sum += input[j] * weight
      weights += weight
    }
    output[i] = weights > 0 ? sum / weights : 0
  }
  return output
}

/** Averages the channels of an AudioBuffer-like source into one. */
export function mixToMono(channels: Float32Array[]): Float32Array {
  if (channels.length === 0) return new Float32Array(0)
  if (channels.length === 1) return channels[0].slice()
  const length = Math.min(...channels.map((channel) => channel.length))
  const mono = new Float32Array(length)
  for (const channel of channels) {
    for (let i = 0; i < length; i++) mono[i] += channel[i]
  }
  const scale = 1 / channels.length
  for (let i = 0; i < length; i++) mono[i] *= scale
  return mono
}
