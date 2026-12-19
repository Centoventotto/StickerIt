import CoreGraphics
import Foundation

/// One sticker as WhatsApp receives it.
public struct WhatsAppSticker: Sendable {
    public var webp: Data
    public var sound: Data?
    public var emojis: [String]
    public var accessibilityText: String?

    public init(webp: Data, sound: Data?, emojis: [String], accessibilityText: String?) {
        self.webp = webp
        self.sound = sound
        self.emojis = emojis
        self.accessibilityText = accessibilityText
    }
}

/// Builds the JSON that a third-party app puts on the pasteboard (type
/// "net.whatsapp.third-party.sticker-pack") before opening whatsapp://stickerPack.
public enum WhatsAppPackPayload {
    public static let pasteboardType = "net.whatsapp.third-party.sticker-pack"
    public static let openURL = URL(string: "whatsapp://stickerPack")!

    public enum PayloadError: Error, LocalizedError, Equatable {
        case tooFewStickers(Int)
        case tooManyStickers(Int)
        case missingText
        case textTooLong

        public var errorDescription: String? {
            switch self {
            case .tooFewStickers(let count):
                return "WhatsApp vuole almeno 3 sticker per pacchetto: questo ne ha \(count)."
            case .tooManyStickers(let count):
                return "WhatsApp accetta al massimo 30 sticker per pacchetto: questo ne ha \(count)."
            case .missingText:
                return "Il pacchetto deve avere un nome e un autore."
            case .textTooLong:
                return "Nome e autore del pacchetto devono stare entro 128 caratteri."
            }
        }
    }

    /// Validates every sticker and sound, then returns the JSON data.
    public static func make(
        identifier: String,
        name: String,
        publisher: String,
        trayPNG: Data,
        stickers: [WhatsAppSticker]
    ) throws -> Data {
        let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let publisher = publisher.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, !publisher.isEmpty, !identifier.isEmpty else { throw PayloadError.missingText }
        guard name.count <= StickerLimits.maxTextLength,
              publisher.count <= StickerLimits.maxTextLength,
              identifier.count < StickerLimits.maxTextLength else { throw PayloadError.textTooLong }
        guard stickers.count >= StickerLimits.minStickersPerPack else { throw PayloadError.tooFewStickers(stickers.count) }
        guard stickers.count <= StickerLimits.maxStickersPerPack else { throw PayloadError.tooManyStickers(stickers.count) }
        try StickerValidator.validateTray(trayPNG)

        var items: [[String: Any]] = []
        for sticker in stickers {
            try StickerValidator.validateAnimatedSticker(sticker.webp)
            var item: [String: Any] = ["image_data": sticker.webp.base64EncodedString()]
            let emojis = canonicalEmojis(sticker.emojis)
            if !emojis.isEmpty { item["emojis"] = emojis }
            if let text = sticker.accessibilityText?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty {
                item["accessibility_text"] = String(text.prefix(StickerLimits.maxAnimatedAccessibilityText))
            }
            if let sound = sticker.sound {
                try StickerValidator.validateSound(sound)
                item["sound_data"] = sound.base64EncodedString()
            }
            items.append(item)
        }

        let json: [String: Any] = [
            "identifier": identifier,
            "name": name,
            "publisher": publisher,
            "tray_image": trayPNG.base64EncodedString(),
            "animated_sticker_pack": true,
            "stickers": items,
        ]
        return try JSONSerialization.data(withJSONObject: json, options: [])
    }

    /// A WhatsApp-safe identifier: letters, digits, "_", "-", "." and spaces, under 128 characters.
    public static func identifier(for id: UUID) -> String {
        "stickerit_" + id.uuidString.replacingOccurrences(of: "-", with: "").lowercased()
    }

    /// The 96 x 96 PNG shown in WhatsApp's sticker tray.
    public static func trayPNG(from image: CGImage) throws -> Data {
        guard let small = ImageFiles.scaled(image, to: StickerLimits.trayIconSize) else {
            throw StickerError.imageExportFailed
        }
        return try ImageFiles.pngData(small)
    }

    /// Keeps at most three emoji, each canonicalised the way the official sample app does.
    public static func canonicalEmojis(_ raw: [String]) -> [String] {
        var result: [String] = []
        for value in raw {
            for character in value where isEmoji(character) {
                var canonical = canonicalEmoji(character)
                if canonical.isEmpty { canonical = String(character) }
                guard !result.contains(canonical) else { continue }
                result.append(canonical)
                if result.count == StickerLimits.maxEmojis { return result }
            }
        }
        return result
    }

    /// The emoji code points of a character, without variation selectors.
    static func canonicalEmoji(_ character: Character) -> String {
        var scalars = String.UnicodeScalarView()
        for scalar in character.unicodeScalars {
            switch scalar.value {
            case 0x1F600...0x1F64F, 0x1F300...0x1F5FF, 0x1F680...0x1F6FF, 0x2600...0x26FF,
                 0x2700...0x27BF, 0x1F1E6...0x1F1FF, 0x1F900...0x1F9FF, 0x200D:
                scalars.append(scalar)
            default:
                continue
            }
        }
        if scalars.allSatisfy({ $0.value == 0x200D }) { return "" }
        return String(scalars)
    }

    static func isEmoji(_ character: Character) -> Bool {
        character.unicodeScalars.contains { scalar in
            scalar.properties.isEmojiPresentation || (scalar.properties.isEmoji && scalar.value > 0x238C)
        }
    }
}
