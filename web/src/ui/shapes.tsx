import type { CaptionPosition, CaptionStyle, ImageMotion, StickerShape, WaveformStyle } from '../engine/types.ts'

/** Small drawings of the sticker shapes, clearer than generic icons. */
export function ShapeGlyph({ shape }: { shape: StickerShape }) {
  const common = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6 }
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      {shape === 'square' ? <rect x="2.5" y="2.5" width="13" height="13" rx="1" {...common} /> : null}
      {shape === 'rounded' ? <rect x="2.5" y="2.5" width="13" height="13" rx="4" {...common} /> : null}
      {shape === 'circle' ? <circle cx="9" cy="9" r="6.7" {...common} /> : null}
    </svg>
  )
}

export function CaptionPositionGlyph({ position }: { position: CaptionPosition }) {
  const y = position === 'top' ? 4 : position === 'middle' ? 8 : 12
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <rect x="2.5" y="2.5" width="13" height="13" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <rect x="5" y={y} width="8" height="2.2" rx="1.1" fill="currentColor" />
    </svg>
  )
}

export const shapeTitles: Record<StickerShape, string> = {
  square: 'Quadrato',
  rounded: 'Arrotondato',
  circle: 'Cerchio',
}

export const motionTitles: Record<ImageMotion, string> = {
  breathe: 'Respiro',
  pulse: 'Al ritmo',
  wobble: 'Oscilla',
  bounce: 'Salta',
}

export const motionIcons: Record<ImageMotion, string> = {
  breathe: 'wind',
  pulse: 'heart-pulse',
  wobble: 'arrows-rotate',
  bounce: 'arrow-up',
}

export const captionPositionTitles: Record<CaptionPosition, string> = {
  top: 'Sopra',
  middle: 'Al centro',
  bottom: 'Sotto',
}

export const captionStyleTitles: Record<CaptionStyle, string> = {
  white: 'Bianco',
  yellow: 'Giallo',
  label: 'Etichetta',
}

export const waveformStyleTitles: Record<WaveformStyle, string> = {
  coral: 'Corallo',
  light: 'Chiaro',
  dark: 'Scuro',
}

export function WaveformSwatch({ style }: { style: WaveformStyle }) {
  const palette = { coral: ['#F04E37', '#FFFFFF'], light: ['#FFFFFF', '#F04E37'], dark: ['#1C1C1E', '#FFFFFF'] }[style]
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <rect x="1" y="1" width="16" height="16" rx="4" fill={palette[0]} stroke="rgba(0,0,0,0.15)" />
      {[5, 7.5, 10, 12.5].map((x, index) => (
        <rect key={x} x={x - 0.75} y={[7, 4.5, 6, 7.5][index]} width="1.5" height={[4, 9, 6, 3][index]} rx="0.75" fill={palette[1]} />
      ))}
    </svg>
  )
}

/** The app mark: a peeled sticker with a sound wave, drawn the same way as the iPhone icon. */
export function BrandMark({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" rx="15" fill="#F04E37" />
      <path d="M15 19a4 4 0 0 1 4-4h26a4 4 0 0 1 4 4v15L34 49H19a4 4 0 0 1-4-4Z" fill="#fff" />
      <path d="M49 34 34 49V38a4 4 0 0 1 4-4Z" fill="#FBD3CC" />
      {[22, 27, 32, 37, 42].map((x, index) => {
        const height = [6, 14, 18, 10, 5][index]
        return <rect key={x} x={x - 1.6} y={30 - height / 2} width="3.2" height={height} rx="1.6" fill="#F04E37" />
      })}
    </svg>
  )
}
