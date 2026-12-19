import Foundation
import SwiftUI
import Observation
import StickerKit

enum LibraryError: LocalizedError {
    case packNotFound
    case stickerNotFound
    case packFull
    case missingFiles

    var errorDescription: String? {
        switch self {
        case .packNotFound: return "Il pacchetto non esiste più."
        case .stickerNotFound: return "Lo sticker non esiste più."
        case .packFull: return "Il pacchetto ha già 30 sticker, il massimo che WhatsApp accetta."
        case .missingFiles: return "Mancano dei file dello sticker. Prova a ricrearlo."
        }
    }
}

/// The user's packs, saved as a JSON index plus one folder per sticker in Application Support.
@MainActor
@Observable
final class LibraryStore {
    private(set) var packs: [StoredPack] = []
    private(set) var isLoaded = false
    private(set) var loadError: String?

    let root: URL

    init(root: URL? = nil) {
        if let root {
            self.root = root
        } else {
            let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            self.root = support.appendingPathComponent("Library", isDirectory: true)
        }
    }

    // MARK: - Files

    private var indexURL: URL { root.appendingPathComponent("library.json") }

    nonisolated func folder(for stickerID: UUID) -> URL {
        root.appendingPathComponent("Stickers", isDirectory: true).appendingPathComponent(stickerID.uuidString, isDirectory: true)
    }

    nonisolated func imageURL(for stickerID: UUID) -> URL {
        folder(for: stickerID).appendingPathComponent("sticker.webp")
    }

    nonisolated func soundURL(for stickerID: UUID) -> URL {
        folder(for: stickerID).appendingPathComponent("sound.opus")
    }

    nonisolated func thumbnailURL(for stickerID: UUID) -> URL {
        folder(for: stickerID).appendingPathComponent("thumbnail.png")
    }

    // MARK: - Loading and saving

    func load() {
        guard !isLoaded else { return }
        defer { isLoaded = true }
        do {
            try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
            guard FileManager.default.fileExists(atPath: indexURL.path) else { return }
            let data = try Data(contentsOf: indexURL)
            let decoder = JSONDecoder()
            decoder.dateDecodingStrategy = .iso8601
            packs = try decoder.decode(LibraryDocument.self, from: data).packs
        } catch {
            loadError = error.localizedDescription
        }
    }

    private func persist() {
        do {
            try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
            let encoder = JSONEncoder()
            encoder.dateEncodingStrategy = .iso8601
            encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
            let data = try encoder.encode(LibraryDocument(version: 1, packs: packs))
            try data.write(to: indexURL, options: .atomic)
        } catch {
            loadError = error.localizedDescription
        }
    }

    // MARK: - Packs

    func pack(_ id: UUID) -> StoredPack? {
        packs.first { $0.id == id }
    }

    private func index(of packID: UUID) throws -> Int {
        guard let index = packs.firstIndex(where: { $0.id == packID }) else { throw LibraryError.packNotFound }
        return index
    }

    @discardableResult
    func createPack(name: String, publisher: String) -> StoredPack {
        let id = UUID()
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let author = publisher.trimmingCharacters(in: .whitespacesAndNewlines)
        let pack = StoredPack(
            id: id,
            identifier: WhatsAppPackPayload.identifier(for: id),
            name: String((trimmed.isEmpty ? suggestedPackName() : trimmed).prefix(StickerLimits.maxTextLength)),
            publisher: String((author.isEmpty ? "StickerIt" : author).prefix(StickerLimits.maxTextLength)),
            createdAt: .now,
            updatedAt: .now,
            sentAt: nil,
            trayStickerID: nil,
            stickers: []
        )
        packs.insert(pack, at: 0)
        persist()
        return pack
    }

    func suggestedPackName() -> String {
        let base = "I miei sticker"
        let names = Set(packs.map(\.name))
        if !names.contains(base) { return base }
        var number = 2
        while names.contains("\(base) \(number)") { number += 1 }
        return "\(base) \(number)"
    }

    func updatePack(_ id: UUID, name: String, publisher: String) {
        guard let index = try? self.index(of: id) else { return }
        let trimmedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedPublisher = publisher.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmedName.isEmpty { packs[index].name = String(trimmedName.prefix(StickerLimits.maxTextLength)) }
        if !trimmedPublisher.isEmpty { packs[index].publisher = String(trimmedPublisher.prefix(StickerLimits.maxTextLength)) }
        packs[index].updatedAt = .now
        persist()
    }

    func deletePack(_ id: UUID) {
        guard let pack = self.pack(id) else { return }
        for sticker in pack.stickers {
            try? FileManager.default.removeItem(at: folder(for: sticker.id))
        }
        packs.removeAll { $0.id == id }
        persist()
    }

    func markSent(_ id: UUID) {
        guard let index = try? self.index(of: id) else { return }
        packs[index].sentAt = .now
        persist()
    }

    func setTray(_ stickerID: UUID, in packID: UUID) {
        guard let index = try? self.index(of: packID) else { return }
        packs[index].trayStickerID = stickerID
        packs[index].updatedAt = .now
        persist()
    }

    // MARK: - Stickers

    @discardableResult
    func add(_ sticker: ComposedSticker, title: String?, emojis: [String], to packID: UUID) throws -> StoredSticker {
        let index = try self.index(of: packID)
        guard !packs[index].isFull else { throw LibraryError.packFull }

        let id = UUID()
        try FileManager.default.createDirectory(at: folder(for: id), withIntermediateDirectories: true)
        try sticker.webp.write(to: imageURL(for: id), options: .atomic)
        if let sound = sticker.sound {
            try sound.write(to: soundURL(for: id), options: .atomic)
        }
        try sticker.thumbnailPNG.write(to: thumbnailURL(for: id), options: .atomic)

        let stored = StoredSticker(
            id: id,
            createdAt: .now,
            title: title,
            emojis: WhatsAppPackPayload.canonicalEmojis(emojis),
            durationMs: sticker.durationMs,
            hasSound: sticker.sound != nil,
            imageBytes: sticker.webp.count,
            soundBytes: sticker.sound?.count ?? 0
        )
        packs[index].stickers.append(stored)
        packs[index].updatedAt = .now
        if packs[index].trayStickerID == nil { packs[index].trayStickerID = id }
        persist()
        return stored
    }

    func deleteSticker(_ stickerID: UUID, from packID: UUID) {
        guard let index = try? self.index(of: packID) else { return }
        packs[index].stickers.removeAll { $0.id == stickerID }
        if packs[index].trayStickerID == stickerID { packs[index].trayStickerID = packs[index].stickers.first?.id }
        packs[index].updatedAt = .now
        try? FileManager.default.removeItem(at: folder(for: stickerID))
        persist()
    }

    func moveSticker(_ stickerID: UUID, from sourceID: UUID, to destinationID: UUID) throws {
        guard sourceID != destinationID else { return }
        let source = try self.index(of: sourceID)
        let destination = try self.index(of: destinationID)
        guard !packs[destination].isFull else { throw LibraryError.packFull }
        guard let position = packs[source].stickers.firstIndex(where: { $0.id == stickerID }) else {
            throw LibraryError.stickerNotFound
        }
        let sticker = packs[source].stickers.remove(at: position)
        if packs[source].trayStickerID == stickerID { packs[source].trayStickerID = packs[source].stickers.first?.id }
        packs[source].updatedAt = .now
        packs[destination].stickers.append(sticker)
        if packs[destination].trayStickerID == nil { packs[destination].trayStickerID = stickerID }
        packs[destination].updatedAt = .now
        persist()
    }

    func reorderStickers(in packID: UUID, from offsets: IndexSet, to destination: Int) {
        guard let index = try? self.index(of: packID) else { return }
        packs[index].stickers.move(fromOffsets: offsets, toOffset: destination)
        packs[index].updatedAt = .now
        persist()
    }

    func updateEmojis(_ emojis: [String], for stickerID: UUID, in packID: UUID) {
        guard let index = try? self.index(of: packID),
              let position = packs[index].stickers.firstIndex(where: { $0.id == stickerID }) else { return }
        packs[index].stickers[position].emojis = WhatsAppPackPayload.canonicalEmojis(emojis)
        packs[index].updatedAt = .now
        persist()
    }

    // MARK: - WhatsApp

    /// The JSON that WhatsApp reads from the pasteboard, with every file checked first.
    func whatsAppPayload(for packID: UUID) async throws -> Data {
        guard let pack = self.pack(packID) else { throw LibraryError.packNotFound }
        let items = pack.stickers.map { sticker in
            (image: imageURL(for: sticker.id), sound: sticker.hasSound ? soundURL(for: sticker.id) : nil, emojis: sticker.emojis)
        }
        guard let trayID = pack.trayID else { throw WhatsAppPackPayload.PayloadError.tooFewStickers(0) }
        let trayURL = imageURL(for: trayID)
        let identifier = pack.identifier
        let name = pack.name
        let publisher = pack.publisher

        return try await Task.detached(priority: .userInitiated) {
            let stickers = try items.map { item -> WhatsAppSticker in
                guard let webp = try? Data(contentsOf: item.image) else { throw LibraryError.missingFiles }
                var sound: Data?
                if let soundURL = item.sound {
                    guard let data = try? Data(contentsOf: soundURL) else { throw LibraryError.missingFiles }
                    sound = data
                }
                return WhatsAppSticker(webp: webp, sound: sound, emojis: item.emojis, accessibilityText: nil)
            }
            guard let trayData = try? Data(contentsOf: trayURL) else { throw LibraryError.missingFiles }
            let tray = try WhatsAppPackPayload.trayPNG(from: try WebPCodec.firstFrame(trayData))
            return try WhatsAppPackPayload.make(
                identifier: identifier,
                name: name,
                publisher: publisher,
                trayPNG: tray,
                stickers: stickers
            )
        }.value
    }

    // MARK: - .stickerit files

    /// Writes the pack as a `.stickerit` file in the temporary folder, ready to share.
    func exportFile(for packID: UUID) async throws -> URL {
        guard let pack = self.pack(packID) else { throw LibraryError.packNotFound }
        let items = pack.stickers.map { sticker in
            (image: imageURL(for: sticker.id), sound: sticker.hasSound ? soundURL(for: sticker.id) : nil,
             emojis: sticker.emojis, title: sticker.title)
        }
        let trayURL = pack.trayID.map { imageURL(for: $0) }
        let name = pack.name
        let publisher = pack.publisher

        return try await Task.detached(priority: .userInitiated) {
            let stickers = try items.map { item in
                StickerPackFile.Sticker(
                    image: try Data(contentsOf: item.image),
                    sound: try item.sound.map { try Data(contentsOf: $0) },
                    emojis: item.emojis,
                    accessibilityText: nil,
                    title: item.title
                )
            }
            var tray: Data?
            if let trayURL, let data = try? Data(contentsOf: trayURL), let frame = try? WebPCodec.firstFrame(data) {
                tray = try? WhatsAppPackPayload.trayPNG(from: frame)
            }
            let file = StickerPackFile(name: name, publisher: publisher, tray: tray, stickers: stickers)
            let folder = FileManager.default.temporaryDirectory.appendingPathComponent("Export", isDirectory: true)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let safeName = name.components(separatedBy: CharacterSet(charactersIn: "/\\:?*\"<>|")).joined(separator: "-")
            let url = folder.appendingPathComponent(safeName.isEmpty ? "Pacchetto" : safeName).appendingPathExtension(StickerPackFile.fileExtension)
            try file.encoded().write(to: url, options: .atomic)
            return url
        }.value
    }

    struct ImportResult {
        var pack: StoredPack
        var imported: Int
        var skipped: Int
    }

    /// Adds the stickers of a `.stickerit` file as a new pack. Stickers that WhatsApp would reject
    /// are skipped.
    func importFile(_ file: StickerPackFile) async throws -> ImportResult {
        let candidates = file.stickers
        let checked: [CheckedSticker] = await Task.detached(priority: .userInitiated) {
            candidates.compactMap { sticker -> CheckedSticker? in
                guard let info = try? StickerValidator.validateAnimatedSticker(sticker.image) else { return nil }
                var sound = sticker.sound
                if let data = sound, (try? StickerValidator.validateSound(data)) == nil { sound = nil }
                guard let frame = try? WebPCodec.firstFrame(sticker.image),
                      let small = ImageFiles.scaled(frame, to: 256),
                      let thumbnail = try? ImageFiles.pngData(small) else { return nil }
                return CheckedSticker(image: sticker.image, sound: sound, thumbnail: thumbnail, durationMs: info.totalDurationMs,
                                      emojis: sticker.emojis ?? [], title: sticker.title)
            }
        }.value

        guard !checked.isEmpty else { throw StickerPackFile.FileError.empty }
        let pack = createPack(name: file.name, publisher: file.publisher)
        var imported = 0
        for item in checked.prefix(StickerLimits.maxStickersPerPack) {
            let composed = ComposedSticker(
                webp: item.image,
                sound: item.sound,
                thumbnailPNG: item.thumbnail,
                durationMs: item.durationMs,
                frameCount: 0,
                quality: 0
            )
            if (try? add(composed, title: item.title, emojis: item.emojis, to: pack.id)) != nil {
                imported += 1
            }
        }
        return ImportResult(pack: self.pack(pack.id) ?? pack, imported: imported, skipped: file.stickers.count - imported)
    }
}

/// A sticker from an imported file that passed WhatsApp's checks.
private struct CheckedSticker: Sendable {
    var image: Data
    var sound: Data?
    var thumbnail: Data
    var durationMs: Int
    var emojis: [String]
    var title: String?
}
