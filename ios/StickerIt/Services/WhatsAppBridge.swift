import StickerKit
import UIKit

/// Hands a sticker pack to WhatsApp the way the official sample app does: JSON on the
/// pasteboard, then the whatsapp://stickerPack URL.
@MainActor
enum WhatsAppBridge {
    private static let pasteboardLifetime: TimeInterval = 60

    static var isInstalled: Bool {
        guard let url = URL(string: "whatsapp://") else { return false }
        return UIApplication.shared.canOpenURL(url)
    }

    static func open() {
        guard let url = URL(string: "whatsapp://") else { return }
        UIApplication.shared.open(url)
    }

    /// Returns false when WhatsApp is not installed.
    @discardableResult
    static func send(payload: Data) -> Bool {
        guard isInstalled else { return false }
        UIPasteboard.general.setItems(
            [[WhatsAppPackPayload.pasteboardType: payload]],
            options: [
                .localOnly: true,
                .expirationDate: Date(timeIntervalSinceNow: pasteboardLifetime),
            ]
        )
        UIApplication.shared.open(WhatsAppPackPayload.openURL)
        return true
    }
}
