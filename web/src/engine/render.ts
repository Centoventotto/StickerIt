import { Limits } from './limits.ts'
import { type Caption, cropDrawRect, type MotionState, type RenderStyle, identityMotion, type WaveformStyle } from './types.ts'

export type Context2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
export type AnyCanvas = HTMLCanvasElement | OffscreenCanvas

export function createCanvas(width: number, height: number): AnyCanvas {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

export function context2D(canvas: AnyCanvas, readFrequently = false): Context2D {
  const context = canvas.getContext('2d', { willReadFrequently: readFrequently }) as Context2D | null
  if (!context) throw new Error('Canvas 2D non disponibile.')
  return context
}

/** The font used for captions, bundled with the site so stickers look the same everywhere. */
export const captionFontFamily = '"Inter", "Segoe UI", system-ui, sans-serif'
export const captionFontWeight = 800

function roundedRectPath(context: Context2D, x: number, y: number, width: number, height: number, radius: number) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2))
  context.moveTo(x + r, y)
  context.lineTo(x + width - r, y)
  context.arcTo(x + width, y, x + width, y + r, r)
  context.lineTo(x + width, y + height - r)
  context.arcTo(x + width, y + height, x + width - r, y + height, r)
  context.lineTo(x + r, y + height)
  context.arcTo(x, y + height, x, y + height - r, r)
  context.lineTo(x, y + r)
  context.arcTo(x, y, x + r, y, r)
  context.closePath()
}

// MARK: - Waveform picture

export const waveformBarCount = 9

const waveformPalettes: Record<WaveformStyle, { background: string; bars: string }> = {
  coral: { background: '#F04E37', bars: '#FFFFFF' },
  light: { background: '#FFFFFF', bars: '#F04E37' },
  dark: { background: '#1C1C1E', bars: '#FFFFFF' },
}

/** Heights (0...1) of the bars at `time`; `level` gives the loudness (0...1) at a time. */
export function waveformBarLevels(time: number, level: (time: number) => number): number[] {
  const center = (waveformBarCount - 1) / 2
  return Array.from({ length: waveformBarCount }, (_, index) => {
    const distance = (index - center) / center
    const weight = 0.55 + 0.45 * Math.cos((distance * Math.PI) / 2)
    const sample = level(time + (index - center) * 0.045)
    return weight * (0.22 + 0.78 * Math.max(0, Math.min(1, sample)))
  })
}

export function drawWaveform(context: Context2D, levels: number[], style: WaveformStyle, size: number) {
  const palette = waveformPalettes[style]
  context.save()
  context.fillStyle = palette.background
  context.fillRect(0, 0, size, size)
  const count = levels.length
  if (count > 0) {
    const barWidth = size * 0.062
    const gap = size * 0.036
    const totalWidth = count * barWidth + (count - 1) * gap
    const maxHeight = size * 0.56
    let x = size / 2 - totalWidth / 2
    context.fillStyle = palette.bars
    context.beginPath()
    for (const level of levels) {
      const height = Math.max(barWidth, maxHeight * level)
      roundedRectPath(context, x, size / 2 - height / 2, barWidth, height, barWidth / 2)
      x += barWidth + gap
    }
    context.fill()
  }
  context.restore()
}

// MARK: - Caption

interface CaptionLayout {
  lines: string[]
  widths: number[]
  ascent: number
  descent: number
  fontSize: number
}

function captionFont(size: number) {
  return `${captionFontWeight} ${size.toFixed(2)}px ${captionFontFamily}`
}

function breakLines(context: Context2D, text: string, maxWidth: number): string[] {
  const lines: string[] = []
  const measure = (value: string) => context.measureText(value).width
  for (const paragraph of text.split(/\r?\n/)) {
    const words = paragraph.split(/\s+/).filter(Boolean)
    if (words.length === 0) continue
    let line = ''
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word
      if (measure(candidate) <= maxWidth) {
        line = candidate
        continue
      }
      if (line) lines.push(line)
      if (measure(word) <= maxWidth) {
        line = word
        continue
      }
      // A single word longer than the line: split it by characters.
      line = ''
      for (const character of Array.from(word)) {
        if (line && measure(line + character) > maxWidth) {
          lines.push(line)
          line = character
        } else {
          line += character
        }
      }
    }
    if (line) lines.push(line)
  }
  return lines
}

function layoutCaption(context: Context2D, text: string, size: number): CaptionLayout {
  const maxWidth = size * 0.84
  let fontSize = size * 0.125
  const minimum = size * 0.06
  for (;;) {
    context.font = captionFont(fontSize)
    const lines = breakLines(context, text, maxWidth)
    if (lines.length <= 2 || fontSize <= minimum) {
      const shown = lines.slice(0, 3)
      const metrics = context.measureText('Hg')
      const ascent = metrics.fontBoundingBoxAscent || fontSize * 0.97
      const descent = metrics.fontBoundingBoxDescent || fontSize * 0.24
      return { lines: shown, widths: shown.map((line) => context.measureText(line).width), ascent, descent, fontSize }
    }
    fontSize -= size * 0.006
  }
}

/** Draws the caption over a square of `size` pixels. */
export function drawCaption(context: Context2D, caption: Caption, size: number) {
  const text = caption.text.trim()
  if (!text) return
  context.save()
  const layout = layoutCaption(context, text, size)
  if (layout.lines.length === 0) {
    context.restore()
    return
  }
  const lineHeight = (layout.ascent + layout.descent) * 1.04
  const blockHeight = lineHeight * layout.lines.length
  const margin = size * 0.07
  const blockTop = caption.position === 'top' ? margin : caption.position === 'middle' ? (size - blockHeight) / 2 : size - margin - blockHeight
  const placed = layout.lines.map((line, index) => ({
    line,
    x: (size - layout.widths[index]) / 2,
    y: blockTop + layout.ascent + index * lineHeight,
  }))

  context.font = captionFont(layout.fontSize)
  context.textAlign = 'left'
  context.textBaseline = 'alphabetic'
  context.lineJoin = 'round'
  context.lineCap = 'round'

  if (caption.style === 'label') {
    let left = Infinity
    let right = -Infinity
    let top = Infinity
    let bottom = -Infinity
    for (const item of placed) {
      const metrics = context.measureText(item.line)
      left = Math.min(left, item.x - metrics.actualBoundingBoxLeft)
      right = Math.max(right, item.x + metrics.actualBoundingBoxRight)
      top = Math.min(top, item.y - metrics.actualBoundingBoxAscent)
      bottom = Math.max(bottom, item.y + metrics.actualBoundingBoxDescent)
    }
    const padX = layout.fontSize * 0.45
    const padY = layout.fontSize * 0.3
    const width = right - left + 2 * padX
    const height = bottom - top + 2 * padY
    context.beginPath()
    roundedRectPath(context, left - padX, top - padY, width, height, Math.min(height / 2, layout.fontSize * 0.5))
    context.fillStyle = 'rgba(255, 255, 255, 0.97)'
    context.fill()
    context.fillStyle = '#121212'
    for (const item of placed) context.fillText(item.line, item.x, item.y)
  } else {
    context.lineWidth = layout.fontSize * 0.2
    context.strokeStyle = '#000000'
    for (const item of placed) context.strokeText(item.line, item.x, item.y)
    context.fillStyle = caption.style === 'yellow' ? '#FFD60A' : '#FFFFFF'
    for (const item of placed) context.fillText(item.line, item.x, item.y)
  }
  context.restore()
}

// MARK: - Sticker

/** Something that can be drawn, with its natural size. */
export interface Drawable {
  image: CanvasImageSource
  width: number
  height: number
}

/**
 * Turns source pictures into sticker frames in two steps, like the iPhone app: the base sticker
 * (crop, shape, white border) and the final frame (movement and caption on top).
 */
export class StickerRenderer {
  readonly size: number
  readonly style: RenderStyle
  private readonly base: AnyCanvas
  private readonly baseContext: Context2D
  private readonly output: AnyCanvas
  private readonly outputContext: Context2D
  private readonly caption: AnyCanvas | null

  constructor(style: RenderStyle, size: number = Limits.canvasSize, readFrequently = true) {
    this.size = size
    this.style = style
    this.base = createCanvas(size, size)
    this.baseContext = context2D(this.base)
    this.output = createCanvas(size, size)
    this.outputContext = context2D(this.output, readFrequently)
    if (style.caption && style.caption.text.trim()) {
      this.caption = createCanvas(size, size)
      drawCaption(context2D(this.caption), style.caption, size)
    } else {
      this.caption = null
    }
  }

  private get borderWidth() {
    return this.size * 0.026
  }

  /** Margin kept around the picture so the white border fits inside the canvas. */
  private get inset() {
    if (this.style.outline) return this.size * 0.016 + this.borderWidth / 2
    return this.style.shape === 'square' ? 0 : this.size * 0.008
  }

  private shapePath(context: Context2D, x: number, y: number, side: number) {
    context.beginPath()
    switch (this.style.shape) {
      case 'square':
        if (this.style.outline) roundedRectPath(context, x, y, side, side, side * 0.05)
        else context.rect(x, y, side, side)
        break
      case 'rounded':
        roundedRectPath(context, x, y, side, side, side * 0.2)
        break
      case 'circle':
        context.ellipse(x + side / 2, y + side / 2, side / 2, side / 2, 0, 0, Math.PI * 2)
        break
    }
  }

  /** Crop, shape and border. The returned canvas is reused by the next call. */
  baseSticker(source: Drawable): AnyCanvas {
    const context = this.baseContext
    const inset = this.inset
    const side = this.size - 2 * inset
    context.clearRect(0, 0, this.size, this.size)
    context.save()
    this.shapePath(context, inset, inset, side)
    context.clip()
    context.imageSmoothingEnabled = true
    context.imageSmoothingQuality = 'high'
    const target = cropDrawRect(this.style.crop, source.width, source.height, { x: inset, y: inset, size: side })
    context.drawImage(source.image, target.x, target.y, target.width, target.height)
    context.restore()
    if (this.style.outline) {
      context.save()
      this.shapePath(context, inset, inset, side)
      context.lineWidth = this.borderWidth
      context.strokeStyle = '#FFFFFF'
      context.stroke()
      context.restore()
    }
    return this.base
  }

  /** Draws the base sticker with the given movement and the caption on top. */
  compose(base: CanvasImageSource | null, motion: MotionState = identityMotion): AnyCanvas {
    const context = this.outputContext
    const size = this.size
    context.clearRect(0, 0, size, size)
    if (base) {
      context.save()
      const center = size / 2
      context.translate(center, center - motion.offsetY * size)
      context.rotate(motion.rotation)
      context.scale(motion.scale, motion.scale)
      context.translate(-center, -center)
      context.imageSmoothingEnabled = true
      context.imageSmoothingQuality = 'high'
      context.drawImage(base, 0, 0, size, size)
      context.restore()
    }
    if (this.caption) context.drawImage(this.caption, 0, 0)
    return this.output
  }

  /** Straight-alpha RGBA of the last composed frame, which is what libwebp expects. */
  pixels(): Uint8ClampedArray<ArrayBuffer> {
    return this.outputContext.getImageData(0, 0, this.size, this.size).data
  }
}

/** A still image as a PNG, scaled to `size` x `size`. */
export async function pngFromCanvas(source: CanvasImageSource, size: number): Promise<Blob> {
  const canvas = createCanvas(size, size)
  const context = context2D(canvas)
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'
  context.drawImage(source, 0, 0, size, size)
  if ('convertToBlob' in canvas) return canvas.convertToBlob({ type: 'image/png' })
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('PNG non disponibile.'))), 'image/png'),
  )
}
