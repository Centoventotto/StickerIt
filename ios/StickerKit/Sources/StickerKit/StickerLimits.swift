import Foundation

/// Requirements for third-party sticker packs, from the official WhatsApp documentation
/// (github.com/WhatsApp/stickers, sticker sounds added in December 2026).
public enum StickerLimits {
    public static let canvasSize = 512
    public static let trayIconSize = 96

    public static let maxAnimatedStickerBytes = 500 * 1024
    public static let maxStaticStickerBytes = 100 * 1024
    public static let maxTrayIconBytes = 50 * 1024

    public static let minFrameDurationMs = 8
    public static let maxAnimationDurationMs = 10_000

    public static let maxSoundBytes = 256 * 1024
    public static let recommendedSoundBytes = 100 * 1024
    public static let maxSoundDurationMs = 10_000

    public static let minStickersPerPack = 3
    public static let maxStickersPerPack = 30
    public static let maxTextLength = 128
    public static let maxEmojis = 3
    public static let maxAnimatedAccessibilityText = 255

    /// WhatsApp for iOS needs at least this version to read sticker sounds.
    public static let minimumWhatsAppVersionForSounds = "2.26.48.23"

    /// We stay a little below the hard limit so a sticker never sits right at the edge.
    public static let targetAnimatedStickerBytes = 480 * 1024

    public static let minClipDuration: Double = 0.5
    public static let maxClipDuration: Double = 10.0

    /// The sticker maker inside WhatsApp keeps about five seconds of a video's own sound.
    public static let nativeEditorSoundSeconds: Double = 5.0
}
