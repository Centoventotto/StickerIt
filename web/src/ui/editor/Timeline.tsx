import { useEffect, useRef } from 'react'

import { type Waveform, waveformPeak } from '../../engine/media.ts'
import { Progress } from '../controls.tsx'
import { Format } from '../format.ts'
import type { PlayheadClock } from './playback.ts'

interface TimelineProps {
  waveform: Waveform | null
  analyzing: number | null
  total: number
  start: number
  duration: number
  clock: PlayheadClock
  onStartChange: (start: number) => void
  silent: boolean
}

interface Palette {
  wave: string
  active: string
  accentSoft: string
  text: string
  border: string
  surface: string
}

let paletteCache: { theme: string; palette: Palette } | null = null

function palette(): Palette {
  const theme = document.documentElement.dataset.theme ?? 'light'
  if (paletteCache?.theme === theme) return paletteCache.palette
  const css = getComputedStyle(document.documentElement)
  const read = (name: string) => css.getPropertyValue(name).trim()
  const value = {
    wave: read('--wave'),
    active: read('--accent'),
    accentSoft: read('--accent-soft'),
    text: read('--text-3'),
    border: read('--border-strong'),
    surface: read('--bg-subtle'),
  }
  paletteCache = { theme, palette: value }
  return value
}

function tickStep(windowLength: number, width: number): number {
  const steps = [0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800]
  for (const step of steps) if ((step / windowLength) * width >= 70) return step
  return 3600
}

function fitCanvas(canvas: HTMLCanvasElement): { context: CanvasRenderingContext2D; width: number; height: number } {
  const ratio = window.devicePixelRatio || 1
  const width = canvas.clientWidth
  const height = canvas.clientHeight
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
  }
  const context = canvas.getContext('2d')!
  context.setTransform(ratio, 0, 0, ratio, 0, 0)
  context.clearRect(0, 0, width, height)
  return { context, width, height }
}

function roundRect(context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) {
  const r = Math.min(radius, width / 2, height / 2)
  context.beginPath()
  context.moveTo(x + r, y)
  context.arcTo(x + width, y, x + width, y + height, r)
  context.arcTo(x + width, y + height, x, y + height, r)
  context.arcTo(x, y + height, x, y, r)
  context.arcTo(x, y, x + width, y, r)
  context.closePath()
}

/** Detail view (selection kept in the middle, the sound scrolls under it) plus an overview of the whole file. */
export function Timeline({ waveform, analyzing, total, start, duration, clock, onStartChange, silent }: TimelineProps) {
  const detail = useRef<HTMLCanvasElement>(null)
  const overview = useRef<HTMLCanvasElement>(null)
  const props = useRef({ waveform, total, start, duration })
  props.current = { waveform, total, start, duration }

  const windowFor = (selectionStart: number, length: number) => {
    const span = Math.min(total, Math.max(3, length * 3))
    const from = Math.min(Math.max(0, total - span), Math.max(0, selectionStart + length / 2 - span / 2))
    return { from, span }
  }

  const draw = (playhead: number | null) => {
    const { waveform: wave, total: length, start: selection, duration: clip } = props.current
    const colors = palette()
    const maxPeak = wave ? Math.max(0.05, wave.peaks.reduce((max, value) => Math.max(max, value), 0)) : 1

    // Detail
    if (detail.current && length > 0) {
      const { context, width, height } = fitCanvas(detail.current)
      const { from, span } = windowFor(selection, clip)
      const x = (time: number) => ((time - from) / span) * width
      const selectionLeft = x(selection)
      const selectionRight = x(selection + clip)

      context.fillStyle = colors.accentSoft
      roundRect(context, selectionLeft, 0, selectionRight - selectionLeft, height, 6)
      context.fill()

      const top = 18
      const usable = height - top - 8
      const middle = top + usable / 2
      const barWidth = 2
      const gap = 1
      for (let px = 0; px < width; px += barWidth + gap) {
        const time = from + (px / width) * span
        const next = from + ((px + barWidth + gap) / width) * span
        const peak = wave ? waveformPeak(wave, time, next) / maxPeak : silent ? 0 : 0.04
        const barHeight = Math.max(2, peak * usable)
        const inside = px + barWidth > selectionLeft && px < selectionRight
        context.fillStyle = inside ? colors.active : colors.wave
        context.fillRect(px, middle - barHeight / 2, barWidth, barHeight)
      }

      context.strokeStyle = colors.active
      context.lineWidth = 2
      roundRect(context, selectionLeft + 1, 1, Math.max(2, selectionRight - selectionLeft - 2), height - 2, 6)
      context.stroke()

      // Time ticks
      const step = tickStep(span, width)
      context.fillStyle = colors.text
      context.font = `500 11px ${getComputedStyle(detail.current).fontFamily}`
      context.textBaseline = 'top'
      for (let index = Math.ceil(from / step - 1e-6); index * step <= from + span; index++) {
        const tick = index * step
        const tx = x(tick)
        if (tx < 2 || tx > width - 40) continue
        context.fillRect(tx, 0, 1, 6)
        const minutes = Math.floor(tick / 60 + 1e-9)
        const seconds = tick - minutes * 60
        const whole = Math.floor(seconds + 1e-9)
        const fraction = Math.round((seconds - whole) * 100)
        const label =
          `${minutes}:${String(whole).padStart(2, '0')}` + (fraction > 0 ? `,${String(fraction).padStart(2, '0').replace(/0$/, '')}` : '')
        context.fillText(label, tx + 4, 2)
      }

      if (playhead !== null) {
        const px = x(selection + playhead)
        context.fillStyle = colors.active
        context.fillRect(px - 1, 0, 2, height)
      }
    }

    // Overview
    if (overview.current && length > 0) {
      const { context, width, height } = fitCanvas(overview.current)
      context.fillStyle = colors.surface
      roundRect(context, 0, 0, width, height, 5)
      context.fill()
      const step = 3
      for (let px = 0; px < width; px += step) {
        const time = (px / width) * length
        const next = ((px + step) / width) * length
        const peak = wave ? waveformPeak(wave, time, next) / maxPeak : 0.04
        const barHeight = Math.max(1, peak * (height - 8))
        context.fillStyle = colors.wave
        context.fillRect(px, height / 2 - barHeight / 2, 2, barHeight)
      }
      const left = (selection / length) * width
      const right = ((selection + clip) / length) * width
      context.fillStyle = colors.accentSoft
      context.fillRect(left, 0, Math.max(3, right - left), height)
      context.strokeStyle = colors.active
      context.lineWidth = 2
      context.strokeRect(left + 1, 1, Math.max(3, right - left) - 2, height - 2)
    }
  }

  const drawRef = useRef(draw)
  drawRef.current = draw

  useEffect(() => {
    drawRef.current(clock.time)
  })

  useEffect(() => clock.subscribe((time) => drawRef.current(time)), [clock])

  useEffect(() => {
    const observer = new ResizeObserver(() => drawRef.current(clock.time))
    if (detail.current) observer.observe(detail.current)
    if (overview.current) observer.observe(overview.current)
    const themeObserver = new MutationObserver(() => drawRef.current(clock.time))
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => {
      observer.disconnect()
      themeObserver.disconnect()
    }
  }, [clock])

  // Dragging the detail view scrolls the sound under the selection.
  const drag = useRef<{ x: number; start: number; span: number; width: number } | null>(null)

  const onDetailDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { x: event.clientX, start, span: windowFor(start, duration).span, width: event.currentTarget.clientWidth }
  }

  const onDetailMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const state = drag.current
    if (!state) return
    const delta = ((event.clientX - state.x) / state.width) * state.span
    onStartChange(state.start - delta)
  }

  const overviewSeek = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const fraction = (event.clientX - rect.left) / rect.width
    onStartChange(fraction * total - duration / 2)
  }

  if (total <= 0) return null

  return (
    <div className="timeline">
      <div className="timeline-bar">
        <div className="group">
          <span className="muted">Inizio</span>
          <strong className="numeric">{Format.clock(start)}</strong>
          <span className="faint">·</span>
          <span className="muted">Fine</span>
          <strong className="numeric">{Format.clock(start + duration)}</strong>
        </div>
        <div className="group faint numeric">
          {analyzing !== null ? `Analisi dell'audio ${Math.round(analyzing * 100)}%` : silent ? 'Video senza audio' : `Durata del file ${Format.clock(total)}`}
        </div>
      </div>
      {analyzing !== null && !waveform ? <Progress value={analyzing} /> : null}
      <canvas
        ref={detail}
        className="timeline-detail"
        aria-label="Tratto selezionato: trascina per spostarlo"
        onPointerDown={onDetailDown}
        onPointerMove={onDetailMove}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
      />
      <canvas
        ref={overview}
        className="timeline-overview"
        aria-label="Panoramica del file: clicca per spostare la selezione"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId)
          overviewSeek(event)
        }}
        onPointerMove={(event) => {
          if (event.buttons & 1) overviewSeek(event)
        }}
      />
    </div>
  )
}
