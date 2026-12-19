import opusWasm from '@evan/opus/wasm/opus.wasm?url'
import opusSimdWasm from '@evan/opus/wasm/simd.wasm?url'

import type { StillEncoder } from './animation.ts'
import { OpusCodec, simdProbe } from './opus-core.ts'
import type { EncodeRequest, EncodeResponse } from './webp-encoder.worker.ts'

let opusPromise: Promise<OpusCodec> | null = null

/** libopus, loaded once. */
export function opusCodec(): Promise<OpusCodec> {
  opusPromise ??= (async () => {
    const url = WebAssembly.validate(simdProbe) ? opusSimdWasm : opusWasm
    const response = await fetch(url)
    if (!response.ok) throw new Error(`Codificatore audio non disponibile (${response.status}).`)
    return OpusCodec.instantiate(await response.arrayBuffer())
  })().catch((error) => {
    opusPromise = null
    throw error
  })
  return opusPromise
}

interface Job {
  request: Omit<EncodeRequest, 'id'>
  resolve: (data: Uint8Array) => void
  reject: (error: Error) => void
}

/** A small pool of workers that encode frames in parallel. */
class WorkerPool implements StillEncoder {
  private readonly workers: Worker[] = []
  private readonly idle: Worker[] = []
  private readonly queue: Job[] = []
  private readonly running = new Map<number, Job>()
  private readonly assigned = new Map<Worker, number>()
  private nextID = 1
  private readonly size: number

  constructor(size: number) {
    this.size = size
  }

  private spawn(): Worker {
    const worker = new Worker(new URL('./webp-encoder.worker.ts', import.meta.url), { type: 'module', name: 'webp-encoder' })
    worker.onmessage = (event: MessageEvent<EncodeResponse>) => {
      const response = event.data
      const job = this.running.get(response.id)
      this.running.delete(response.id)
      this.assigned.delete(worker)
      this.idle.push(worker)
      if (job) {
        if ('webp' in response) job.resolve(new Uint8Array(response.webp))
        else job.reject(new Error(`La compressione dell'immagine non è riuscita (${response.error}).`))
      }
      this.pump()
    }
    worker.onerror = (event) => {
      event.preventDefault()
      const id = this.assigned.get(worker)
      this.assigned.delete(worker)
      const index = this.workers.indexOf(worker)
      if (index >= 0) this.workers.splice(index, 1)
      worker.terminate()
      if (id !== undefined) {
        const job = this.running.get(id)
        this.running.delete(id)
        job?.reject(new Error('Il codificatore delle immagini si è interrotto. Riprova.'))
      }
      this.pump()
    }
    this.workers.push(worker)
    return worker
  }

  private pump() {
    while (this.queue.length > 0) {
      let worker = this.idle.pop()
      if (!worker && this.workers.length < this.size) worker = this.spawn()
      if (!worker) return
      const job = this.queue.shift()!
      const id = this.nextID++
      this.running.set(id, job)
      this.assigned.set(worker, id)
      worker.postMessage({ id, ...job.request } satisfies EncodeRequest, [job.request.pixels])
    }
  }

  encode(pixels: Uint8ClampedArray<ArrayBuffer>, width: number, height: number, quality: number): Promise<Uint8Array> {
    // The buffer is handed over to the worker: always send a private copy.
    const buffer = pixels.byteOffset === 0 && pixels.byteLength === pixels.buffer.byteLength ? pixels.buffer : pixels.slice().buffer
    return new Promise((resolve, reject) => {
      this.queue.push({ request: { pixels: buffer, width, height, quality }, resolve, reject })
      this.pump()
    })
  }
}

let pool: WorkerPool | null = null

export function webpEncoder(): StillEncoder {
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4
  pool ??= new WorkerPool(Math.max(1, Math.min(6, cores - 1)))
  return pool
}
