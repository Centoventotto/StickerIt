import { useEffect, useMemo, useRef, useState } from 'react'

import { smoothedLevel, videoOrigin } from '../../engine/composer.ts'
import type { Drawable } from '../../engine/render.ts'
import { context2D, createCanvas, drawWaveform, StickerRenderer, waveformBarLevels } from '../../engine/render.ts'
import { clampCrop, type CropSpec, defaultCrop, identityMotion, maxZoom, motionState, type RenderStyle, wrappedTime } from '../../engine/types.ts'
import { errorMessage } from '../controls.tsx'
import { type EditorState, hasSound, recipe, sources, sourceSize } from './model.ts'
import { audioContext, FrameFeed, type PlayheadClock, playSamples, processedClip } from './playback.ts'

interface PreviewProps {
  state: EditorState
  style: RenderStyle
  playing: boolean
  clock: PlayheadClock
  onStop: () => void
  onCrop: (crop: CropSpec) => void
  onError: (message: string) => void
}

const stillLevel = () => 0.6

/** The live sticker: crop gestures when idle, real-time animation with sound when playing. */
export function Preview({ state, style, playing, clock, onStop, onCrop, onError }: PreviewProps) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const renderer = useMemo(() => new StickerRenderer(style, 512, false), [style])
  const rendererRef = useRef(renderer)
  rendererRef.current = renderer
  const wave = useMemo(() => {
    const surface = createCanvas(512, 512)
    return { surface, context: context2D(surface) }
  }, [])
  const [loading, setLoading] = useState(false)
  const [panning, setPanning] = useState(false)
  const lastFrame = useRef<{ key: string; picture: Drawable } | null>(null)
  const stateRef = useRef(state)
  stateRef.current = state

  const canPan = state.visualKind === 'video' || state.visualKind === 'image'

  /** Draws the sticker for a picture (or the wave at `time`) on the visible canvas. */
  const paint = (picture: Drawable | null, time: number, level: (time: number) => number) => {
    const target = canvas.current
    if (!target) return
    const current = stateRef.current
    const active = rendererRef.current
    let base: CanvasImageSource | null = null
    let motion = identityMotion
    if (current.visualKind === 'waveform') {
      drawWaveform(wave.context, waveformBarLevels(time, level), current.waveformStyle, 512)
      base = active.baseSticker({ image: wave.surface, width: 512, height: 512 })
    } else if (picture) {
      base = active.baseSticker(picture)
      if (current.visualKind === 'image') motion = motionState(current.motion, time, smoothedLevel(level, time))
    }
    const frame = active.compose(base, motion)
    const context = target.getContext('2d')!
    context.clearRect(0, 0, target.width, target.height)
    context.drawImage(frame, 0, 0, target.width, target.height)
  }

  // Still preview: the first frame of the selection, redrawn when anything changes.
  const videoKey =
    state.visualKind === 'video' && state.videoMedia?.video
      ? `${state.videoMedia.file.name}:${state.videoMedia.file.size}:${(() => {
          const origin = state.videoMedia === state.audioMedia ? state.start : state.audioMedia ? state.visualStart : state.start
          return wrappedTime(origin, origin, state.videoMedia.video.duration).toFixed(3)
        })()}`
      : null

  useEffect(() => {
    if (playing) return
    const current = stateRef.current
    if (current.visualKind === 'image') {
      paint(current.pictureMedia?.picture ?? null, 0, stillLevel)
      return
    }
    if (current.visualKind === 'waveform') {
      paint(null, 0, stillLevel)
      return
    }
    const video = current.videoMedia?.video
    if (!video || !videoKey) return
    if (lastFrame.current?.key === videoKey) {
      paint(lastFrame.current.picture, 0, stillLevel)
      return
    }
    let alive = true
    setLoading(true)
    const origin = Number(videoKey.split(':').pop())
    video
      .frameAt(origin)
      .then((picture) => {
        if (!alive) return
        lastFrame.current = { key: videoKey, picture }
        paint(picture, 0, stillLevel)
      })
      .catch((error) => alive && onError(errorMessage(error)))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, videoKey, renderer, state.visualKind, state.waveformStyle, state.motion, state.pictureMedia])

  // Playback.
  const playKey = `${state.start}|${state.duration}|${state.visualStart}|${state.normalize}|${state.gainDB}|${state.includeSound}|${state.visualKind}|${state.audioMedia?.file.name}|${state.videoMedia?.file.name}|${state.pictureMedia?.file.name}`
  useEffect(() => {
    if (!playing) return
    const current = stateRef.current
    const stickerSources = sources(current)
    if (!stickerSources) {
      onStop()
      return
    }
    const clipRecipe = recipe(current)
    const duration = clipRecipe.duration
    let frameRequest = 0
    let stopped = false
    let sourceNode: AudioBufferSourceNode | null = null
    let feed: FrameFeed | null = null
    let feedStart = 0

    const visual = stickerSources.visual
    const origin = videoOrigin(stickerSources, clipRecipe)
    const openFeed = (from: number) => {
      if (visual.kind !== 'video') return
      feed?.close()
      feedStart = from
      feed = new FrameFeed(visual.video, from, Math.min(visual.video.duration, origin + duration + 0.2))
    }

    const run = async () => {
      let level: (time: number) => number = () => 0.35
      let startTime: number
      let now: () => number
      if (hasSound(current) && current.audioMedia?.audio) {
        const clip = await processedClip(current.audioMedia.audio, clipRecipe.start, duration, clipRecipe.audio)
        if (stopped) return
        level = clip.level
        if (clip.samples.length > 0) {
          const played = playSamples(clip.samples)
          sourceNode = played.source
          startTime = played.startTime
          const context = audioContext()
          now = () => context.currentTime
        } else {
          startTime = performance.now() / 1000 + 0.06
          now = () => performance.now() / 1000
        }
      } else {
        startTime = performance.now() / 1000 + 0.06
        now = () => performance.now() / 1000
      }
      openFeed(origin)
      let lastVideoTime = -1
      let shown: Drawable | null = lastFrame.current?.picture ?? null

      const tick = () => {
        if (stopped) return
        const time = Math.max(0, now() - startTime)
        if (time >= duration) {
          clock.set(null)
          onStop()
          return
        }
        if (visual.kind === 'video') {
          const videoTime = wrappedTime(origin + time, origin, visual.video.duration)
          if (videoTime + 0.05 < lastVideoTime || (feed && videoTime < feedStart)) openFeed(origin)
          lastVideoTime = videoTime
          const frame = feed?.frameAt(videoTime)
          if (frame) shown = { image: frame.image, width: visual.video.width, height: visual.video.height }
          paint(shown, time, level)
        } else if (visual.kind === 'image') {
          paint(visual.picture, time, level)
        } else {
          paint(null, time, level)
        }
        clock.set(time)
        frameRequest = requestAnimationFrame(tick)
      }
      frameRequest = requestAnimationFrame(tick)
    }

    run().catch((error) => {
      if (!stopped) {
        onError(errorMessage(error))
        onStop()
      }
    })

    return () => {
      stopped = true
      cancelAnimationFrame(frameRequest)
      try {
        sourceNode?.stop()
      } catch {
        // already stopped
      }
      sourceNode?.disconnect()
      feed?.close()
      clock.set(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, playKey])

  // Crop gestures: drag to move, wheel or pinch to zoom, double click to reset.
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const gesture = useRef<{ crop: CropSpec; distance: number; midX: number; midY: number } | null>(null)

  const moveCrop = (base: CropSpec, dx: number, dy: number, zoom: number) => {
    const element = canvas.current
    if (!element) return
    const size = sourceSize(stateRef.current)
    const shorter = Math.min(size.width, size.height)
    const display = element.clientWidth || 1
    const next = clampCrop(
      {
        zoom,
        centerX: base.centerX - (dx * shorter) / (display * zoom * size.width),
        centerY: base.centerY - (dy * shorter) / (display * zoom * size.height),
      },
      size.width,
      size.height,
    )
    onCrop(next)
  }

  const startGesture = () => {
    const points = [...pointers.current.values()]
    if (points.length === 0) {
      gesture.current = null
      return
    }
    const midX = points.reduce((sum, point) => sum + point.x, 0) / points.length
    const midY = points.reduce((sum, point) => sum + point.y, 0) / points.length
    const distance = points.length > 1 ? Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y) : 0
    gesture.current = { crop: stateRef.current.crop, distance, midX, midY }
  }

  // Wheel zoom needs a non-passive listener to keep the page from scrolling.
  const frame = useRef<HTMLDivElement>(null)
  const wheelHandler = useRef<(event: WheelEvent) => void>(() => undefined)
  wheelHandler.current = (event: WheelEvent) => {
    if (!canPan) return
    event.preventDefault()
    const crop = stateRef.current.crop
    const zoom = Math.min(maxZoom, Math.max(1, crop.zoom * Math.exp(-event.deltaY * 0.0015)))
    moveCrop(crop, 0, 0, zoom)
  }
  useEffect(() => {
    const element = frame.current
    if (!element) return
    const listener = (event: WheelEvent) => wheelHandler.current(event)
    element.addEventListener('wheel', listener, { passive: false })
    return () => element.removeEventListener('wheel', listener)
  }, [])

  return (
    <div
      ref={frame}
      className={`preview-frame checker${canPan ? ' can-pan' : ''}${panning ? ' panning' : ''}`}
      onPointerDown={(event) => {
        if (!canPan || event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
        startGesture()
        setPanning(true)
      }}
      onPointerMove={(event) => {
        if (!pointers.current.has(event.pointerId) || !gesture.current) return
        pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
        const points = [...pointers.current.values()]
        const midX = points.reduce((sum, point) => sum + point.x, 0) / points.length
        const midY = points.reduce((sum, point) => sum + point.y, 0) / points.length
        const start = gesture.current
        let zoom = start.crop.zoom
        if (points.length > 1 && start.distance > 0) {
          const distance = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y)
          zoom = Math.min(maxZoom, Math.max(1, start.crop.zoom * (distance / start.distance)))
        }
        moveCrop(start.crop, midX - start.midX, midY - start.midY, zoom)
      }}
      onPointerUp={(event) => {
        pointers.current.delete(event.pointerId)
        startGesture()
        if (pointers.current.size === 0) setPanning(false)
      }}
      onPointerCancel={(event) => {
        pointers.current.delete(event.pointerId)
        startGesture()
        if (pointers.current.size === 0) setPanning(false)
      }}
      onDoubleClick={() => canPan && onCrop(defaultCrop())}
    >
      <canvas ref={canvas} width={512} height={512} aria-label="Anteprima dello sticker" role="img" />
      {loading ? (
        <div className="preview-loading">
          <div className="spinner" />
        </div>
      ) : null}
    </div>
  )
}
