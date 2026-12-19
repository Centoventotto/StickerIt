import Foundation

/// The same checks WhatsApp runs when a pack is added: if one sticker or sound fails them,
/// WhatsApp rejects the whole pack, so we run them first.
public enum StickerValidator {
    @discardableResult
    public static func validateAnimatedSticker(_ data: Data) throws -> WebPInfo {
        guard !data.isEmpty else { throw StickerError.invalidImage("file vuoto") }
        guard data.count <= StickerLimits.maxAnimatedStickerBytes else {
            throw StickerError.stickerTooLarge(data.count)
        }
        let info = try WebPCodec.info(of: data)
        guard info.width == StickerLimits.canvasSize, info.height == StickerLimits.canvasSize else {
            throw StickerError.invalidImage("dimensioni \(info.width)x\(info.height), servono 512x512")
        }
        guard info.isAnimated else { throw StickerError.invalidImage("non è animato") }
        guard info.minFrameDurationMs >= StickerLimits.minFrameDurationMs else {
            throw StickerError.invalidImage("fotogrammi troppo brevi")
        }
        guard info.totalDurationMs <= StickerLimits.maxAnimationDurationMs else {
            throw StickerError.invalidImage("animazione oltre 10 secondi")
        }
        return info
    }

    /// Checks a sticker sound and returns its duration in milliseconds.
    @discardableResult
    public static func validateSound(_ data: Data) throws -> Double {
        guard !data.isEmpty else { throw StickerError.invalidSound("file vuoto") }
        guard data.count <= StickerLimits.maxSoundBytes else { throw StickerError.soundTooLarge(data.count) }
        let bytes = [UInt8](data.prefix(36))
        guard bytes.count >= 36,
              Array(bytes[0..<4]) == Array("OggS".utf8),
              Array(bytes[28..<36]) == Array("OpusHead".utf8) else {
            throw StickerError.invalidSound("non è Ogg Opus")
        }
        let parsed = try OggOpusReader.read(data)
        guard parsed.pages.allSatisfy(\.checksumValid) else { throw StickerError.invalidSound("checksum Ogg") }
        guard let durationMs = OpusSound.durationMs(of: data), durationMs > 0 else {
            throw StickerError.invalidSound("durata non leggibile")
        }
        guard durationMs <= Double(StickerLimits.maxSoundDurationMs) else {
            throw StickerError.soundTooLong(durationMs / 1000)
        }
        return durationMs
    }

    public static func validateTray(_ png: Data) throws {
        guard !png.isEmpty, png.count <= StickerLimits.maxTrayIconBytes else {
            throw StickerError.invalidImage("icona del pacchetto oltre 50 KB")
        }
        let image = try ImageFiles.load(data: png, maxPixelSize: 512)
        guard image.width == StickerLimits.trayIconSize, image.height == StickerLimits.trayIconSize else {
            throw StickerError.invalidImage("icona del pacchetto non 96x96")
        }
    }
}
