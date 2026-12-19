/** WhatsApp's rules for sticker packs, from github.com/WhatsApp/stickers. */
export const Limits = {
  canvasSize: 512,
  trayIconSize: 96,

  maxAnimatedStickerBytes: 500 * 1024,
  maxTrayIconBytes: 50 * 1024,
  minFrameDurationMs: 8,
  maxAnimationDurationMs: 10_000,

  maxSoundBytes: 256 * 1024,
  recommendedSoundBytes: 100 * 1024,
  maxSoundDurationMs: 10_000,

  minStickersPerPack: 3,
  maxStickersPerPack: 30,
  maxTextLength: 128,
  maxEmojis: 3,

  minimumWhatsAppVersionForSounds: '2.26.48.23',
  minimumAndroidVersionForSounds: '2.26.48.10',

  /** A little below the limit, so the encoder never lands on the edge. */
  targetAnimatedStickerBytes: 480 * 1024,

  minClipDuration: 0.5,
  maxClipDuration: 10,

  sampleRate: 48_000,
} as const

export class StickerError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'StickerError'
  }
}
