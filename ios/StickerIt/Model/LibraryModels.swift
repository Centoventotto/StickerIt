import Foundation
import StickerKit

struct StoredSticker: Codable, Identifiable, Hashable {
    var id: UUID
    var createdAt: Date
    var title: String?
    var emojis: [String]
    var durationMs: Int
    var hasSound: Bool
    var imageBytes: Int
    var soundBytes: Int
}

struct StoredPack: Codable, Identifiable, Hashable {
    var id: UUID
    /// Identifier sent to WhatsApp; it never changes, so sending again updates the same pack.
    var identifier: String
    var name: String
    var publisher: String
    var createdAt: Date
    var updatedAt: Date
    var sentAt: Date?
    var trayStickerID: UUID?
    var stickers: [StoredSticker]

    var isReadyForWhatsApp: Bool {
        stickers.count >= StickerLimits.minStickersPerPack && stickers.count <= StickerLimits.maxStickersPerPack
    }

    var isFull: Bool { stickers.count >= StickerLimits.maxStickersPerPack }

    var missingForWhatsApp: Int { max(0, StickerLimits.minStickersPerPack - stickers.count) }

    var soundCount: Int { stickers.filter(\.hasSound).count }

    var trayID: UUID? { trayStickerID ?? stickers.first?.id }

    enum WhatsAppState {
        case notSent
        case upToDate
        case changed
    }

    var whatsAppState: WhatsAppState {
        guard let sentAt else { return .notSent }
        return sentAt >= updatedAt ? .upToDate : .changed
    }
}

struct LibraryDocument: Codable {
    var version: Int
    var packs: [StoredPack]
}

/// Media chosen as the starting point of a new sticker.
struct ImportedMedia: Identifiable, Equatable {
    let id = UUID()
    /// File that provides the sound (can be the same file as `videoURL`).
    var audioURL: URL?
    /// Movie used as the picture.
    var videoURL: URL?
    /// Still picture.
    var imageURL: URL?
    var title: String?

    static func == (lhs: ImportedMedia, rhs: ImportedMedia) -> Bool { lhs.id == rhs.id }
}
