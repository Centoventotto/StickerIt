/// <reference lib="webworker" />
// Encodes still frames to WebP with libwebp (jSquash build), several workers in parallel.
import encode, { init } from '@jsquash/webp/encode'
import plainWasm from '@jsquash/webp/codec/enc/webp_enc.wasm?url'
import simdWasm from '@jsquash/webp/codec/enc/webp_enc_simd.wasm?url'
import { simd } from 'wasm-feature-detect'

export interface EncodeRequest {
  id: number
  pixels: ArrayBuffer
  width: number
  height: number
  quality: number
}

export type EncodeResponse = { id: number; webp: ArrayBuffer } | { id: number; error: string }

let ready: Promise<unknown> | null = null

function prepare() {
  ready ??= (async () => {
    const useSimd = await simd()
    const response = await fetch(useSimd ? simdWasm : plainWasm)
    if (!response.ok) throw new Error(`codificatore WebP non disponibile (${response.status})`)
    const module = await WebAssembly.compile(await response.arrayBuffer())
    await init(module as never)
  })()
  return ready
}

const scope = self as unknown as DedicatedWorkerGlobalScope

scope.onmessage = async (event: MessageEvent<EncodeRequest>) => {
  const { id, pixels, width, height, quality } = event.data
  try {
    await prepare()
    const data = new Uint8ClampedArray(pixels)
    const webp = await encode({ data, width, height, colorSpace: 'srgb' } as ImageData, { quality, method: 4 })
    scope.postMessage({ id, webp } satisfies EncodeResponse, [webp])
  } catch (error) {
    ready = null
    scope.postMessage({ id, error: error instanceof Error ? error.message : String(error) } satisfies EncodeResponse)
  }
}
