import { loudnessLevels } from '../../engine/composer.ts'
import { Limits } from '../../engine/limits.ts'
import { processAudio } from '../../engine/loudness.ts'
import type { AudioSource, VideoFrame, VideoSource } from '../../engine/media.ts'
import type { AudioOptions } from '../../engine/types.ts'

let sharedContext: AudioContext | null = null

export function audioContext(): AudioContext {
  if (!sharedContext || sharedContext.state === 'closed') {
    sharedContext = new AudioContext({ latencyHint: 'interactive' })
  }
  return sharedContext
}

export interface ProcessedClip {
  key: string
  samples: Float32Array
  level: (time: number) => number
}

const clipCache = new WeakMap<AudioSource, ProcessedClip>()

/** The selected stretch, processed exactly as it will sound in the sticker. */
export async function processedClip(source: AudioSource, start: number, duration: number, options: AudioOptions): Promise<ProcessedClip> {
  const key = `${start.toFixed(3)}|${duration.toFixed(3)}|${options.normalize}|${options.gainDB}`
  const cached = clipCache.get(source)
  if (cached?.key === key) return cached
  const raw = await source.segment(start, duration)
  const samples = raw.length > 0 ? processAudio(raw, options) : raw
  const clip = { key, samples, level: loudnessLevels(samples.length ? samples : null, duration) }
  clipCache.set(source, clip)
  return clip
}

export function playSamples(samples: Float32Array, when = 0): { source: AudioBufferSourceNode; startTime: number } {
  const context = audioContext()
  const buffer = context.createBuffer(1, Math.max(1, samples.length), Limits.sampleRate)
  buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0)
  const source = context.createBufferSource()
  source.buffer = buffer
  source.connect(context.destination)
  const startTime = context.currentTime + 0.06 + when
  source.start(startTime)
  return { source, startTime }
}

/** Decoded frames of a video stretch, kept a few frames ahead of the playhead. */
export class FrameFeed {
  private iterator: AsyncGenerator<VideoFrame>
  private readonly buffer: VideoFrame[] = []
  private done = false
  private pumping = false
  private closed = false

  constructor(video: VideoSource, start: number, end: number) {
    this.iterator = video.stream(start, end)
    void this.pump()
  }

  private async pump() {
    if (this.pumping || this.done || this.closed) return
    this.pumping = true
    try {
      while (!this.done && !this.closed && this.buffer.length < 3) {
        const next = await this.iterator.next()
        if (next.done) this.done = true
        else this.buffer.push(next.value)
      }
    } catch {
      this.done = true
    } finally {
      this.pumping = false
    }
  }

  get exhausted() {
    return this.done && this.buffer.length <= 1
  }

  /** The latest decoded frame shown at `time` (seconds in the video). */
  frameAt(time: number): VideoFrame | null {
    while (this.buffer.length > 1 && this.buffer[1].timestamp <= time + 0.001) this.buffer.shift()
    void this.pump()
    return this.buffer[0] ?? null
  }

  close() {
    this.closed = true
    void this.iterator.return(undefined).catch(() => undefined)
  }
}

/** A tiny publisher of the playhead, so the timeline can redraw without React renders. */
export class PlayheadClock {
  private listeners = new Set<(time: number | null) => void>()
  time: number | null = null

  set(time: number | null) {
    this.time = time
    for (const listener of this.listeners) listener(time)
  }

  subscribe(listener: (time: number | null) => void) {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
}
