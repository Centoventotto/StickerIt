import Foundation

/// The `.stickerit` file shared by the iPhone app, the Windows app and the web site: a JSON
/// document with the WhatsApp-ready WebP and Opus files encoded in base64.
///
/// ```json
/// {
///   "format": "stickerit.pack", "version": 1,
///   "name": "...", "publisher": "...", "tray": "<base64 PNG 96x96, optional>",
///   "stickers": [
///     { "image": "<base64 WebP 512x512>", "sound": "<base64 Ogg Opus, optional>",
///       "emojis": ["..."], "accessibility_text": "...", "title": "..." }
///   ]
/// }
/// ```
public struct StickerPackFile: Codable, Sendable {
    public static let formatName = "stickerit.pack"
    public static let fileExtension = "stickerit"
    public static let currentVersion = 1

    public var format: String
    public var version: Int
    public var name: String
    public var publisher: String
    public var tray: Data?
    public var stickers: [Sticker]

    public struct Sticker: Codable, Sendable {
        public var image: Data
        public var sound: Data?
        public var emojis: [String]?
        public var accessibilityText: String?
        public var title: String?

        enum CodingKeys: String, CodingKey {
            case image
            case sound
            case emojis
            case accessibilityText = "accessibility_text"
            case title
        }

        public init(image: Data, sound: Data?, emojis: [String]?, accessibilityText: String?, title: String?) {
            self.image = image
            self.sound = sound
            self.emojis = emojis
            self.accessibilityText = accessibilityText
            self.title = title
        }
    }

    public init(name: String, publisher: String, tray: Data?, stickers: [Sticker]) {
        format = Self.formatName
        version = Self.currentVersion
        self.name = name
        self.publisher = publisher
        self.tray = tray
        self.stickers = stickers
    }

    public enum FileError: Error, LocalizedError {
        case notAStickerItFile
        case newerVersion(Int)
        case empty

        public var errorDescription: String? {
            switch self {
            case .notAStickerItFile: return "Il file non è un pacchetto StickerIt."
            case .newerVersion: return "Il pacchetto è stato creato con una versione più recente di StickerIt. Aggiorna l'app."
            case .empty: return "Il pacchetto non contiene sticker."
            }
        }
    }

    public func encoded() throws -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        return try encoder.encode(self)
    }

    public static func decode(_ data: Data) throws -> StickerPackFile {
        let file: StickerPackFile
        do {
            file = try JSONDecoder().decode(StickerPackFile.self, from: data)
        } catch {
            throw FileError.notAStickerItFile
        }
        guard file.format == formatName else { throw FileError.notAStickerItFile }
        guard file.version <= currentVersion else { throw FileError.newerVersion(file.version) }
        guard !file.stickers.isEmpty else { throw FileError.empty }
        return file
    }
}
