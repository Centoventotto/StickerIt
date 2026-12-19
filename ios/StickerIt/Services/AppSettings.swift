import Foundation
import StickerKit

/// Keys and defaults of the preferences stored with @AppStorage.
enum SettingsKey {
    static let publisher = "publisher"
    static let normalizeAudio = "normalizeAudio"
    static let youTubeFallback = "youTubeFallback"
    static let defaultShape = "defaultShape"
    static let defaultOutline = "defaultOutline"
    static let lastPackID = "lastPackID"
}

enum SettingsDefault {
    static let publisher = "StickerIt"
    static let normalizeAudio = true
    static let youTubeFallback = true
    static let defaultShape = StickerShape.rounded.rawValue
    static let defaultOutline = true
}

extension UserDefaults {
    var stickerPublisher: String {
        let value = string(forKey: SettingsKey.publisher)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return value.isEmpty ? SettingsDefault.publisher : value
    }

    var normalizeAudio: Bool {
        object(forKey: SettingsKey.normalizeAudio) as? Bool ?? SettingsDefault.normalizeAudio
    }

    var youTubeFallback: Bool {
        object(forKey: SettingsKey.youTubeFallback) as? Bool ?? SettingsDefault.youTubeFallback
    }

    var defaultShape: StickerShape {
        StickerShape(rawValue: string(forKey: SettingsKey.defaultShape) ?? "") ?? .rounded
    }

    var defaultOutline: Bool {
        object(forKey: SettingsKey.defaultOutline) as? Bool ?? SettingsDefault.defaultOutline
    }

    var lastPackID: UUID? {
        get { string(forKey: SettingsKey.lastPackID).flatMap(UUID.init(uuidString:)) }
        set { set(newValue?.uuidString, forKey: SettingsKey.lastPackID) }
    }
}
