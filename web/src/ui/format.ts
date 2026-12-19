const decimal = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const integer = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 0 })

export const Format = {
  /** "3,0 s" */
  seconds(value: number): string {
    return `${decimal.format(value)} s`
  },

  /** "1:04,2" */
  clock(value: number): string {
    const safe = Math.max(0, value)
    const minutes = Math.floor(safe / 60)
    const rest = safe - minutes * 60
    const seconds = Math.floor(rest)
    const tenths = Math.floor((rest - seconds) * 10 + 1e-6)
    return `${minutes}:${String(seconds).padStart(2, '0')},${tenths}`
  },

  /** "312 KB", "1,4 MB" */
  bytes(value: number): string {
    if (value < 1024) return `${integer.format(value)} byte`
    if (value < 1024 * 1024) return `${integer.format(Math.round(value / 1024))} KB`
    return `${decimal.format(value / (1024 * 1024))} MB`
  },

  stickerCount(count: number): string {
    return count === 1 ? '1 sticker' : `${count} sticker`
  },

  decibels(value: number): string {
    const rounded = Math.round(value)
    if (rounded === 0) return '0 dB'
    return `${rounded > 0 ? '+' : '−'}${Math.abs(rounded)} dB`
  },

  zoom(value: number): string {
    return `${integer.format(Math.round(value * 100))}%`
  },

  relativeDate(timestamp: number): string {
    return new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long', year: 'numeric' }).format(timestamp)
  },
}
