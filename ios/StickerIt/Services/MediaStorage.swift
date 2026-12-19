import CoreTransferable
import Foundation
import UniformTypeIdentifiers

/// Temporary copies of the media the user picks. They live in Caches and are removed after a day.
enum MediaStorage {
    static var importsDirectory: URL {
        let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        let folder = caches.appendingPathComponent("Imports", isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
    }

    static func newURL(extension pathExtension: String) -> URL {
        let ext = pathExtension.isEmpty ? "dat" : pathExtension.lowercased()
        return importsDirectory.appendingPathComponent(UUID().uuidString).appendingPathExtension(ext)
    }

    /// Copies a file the app may only read for a short time (Files, Open In, Photos).
    static func copyIn(_ url: URL) throws -> URL {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let destination = newURL(extension: url.pathExtension)
        try FileManager.default.copyItem(at: url, to: destination)
        return destination
    }

    static func cleanUp() {
        let folder = importsDirectory
        let limit = Date().addingTimeInterval(-24 * 60 * 60)
        guard let files = try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.contentModificationDateKey]) else { return }
        for file in files {
            let date = (try? file.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? .distantPast
            if date < limit { try? FileManager.default.removeItem(at: file) }
        }
        let inbox = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("Inbox", isDirectory: true)
        if let files = try? FileManager.default.contentsOfDirectory(at: inbox, includingPropertiesForKeys: nil) {
            for file in files { try? FileManager.default.removeItem(at: file) }
        }
    }

    enum Kind {
        case movie
        case audio
        case image
        case pack
        case unknown
    }

    static func kind(of url: URL) -> Kind {
        if url.pathExtension.lowercased() == "stickerit" { return .pack }
        guard let type = UTType(filenameExtension: url.pathExtension) else { return .unknown }
        if type.conforms(to: .movie) || type.conforms(to: .video) { return .movie }
        if type.conforms(to: .audio) { return .audio }
        if type.conforms(to: .image) { return .image }
        return .unknown
    }

    /// Builds the starting media of the editor from a file.
    static func media(for url: URL, title: String? = nil) -> ImportedMedia? {
        switch kind(of: url) {
        case .movie:
            return ImportedMedia(audioURL: url, videoURL: url, imageURL: nil, title: title)
        case .audio:
            return ImportedMedia(audioURL: url, videoURL: nil, imageURL: nil, title: title ?? url.deletingPathExtension().lastPathComponent)
        case .image:
            return ImportedMedia(audioURL: nil, videoURL: nil, imageURL: url, title: title)
        case .pack, .unknown:
            return nil
        }
    }
}

/// A movie from the photo library, copied into the imports folder.
struct PickedMovie: Transferable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(contentType: .movie) { movie in
            SentTransferredFile(movie.url)
        } importing: { received in
            let destination = MediaStorage.newURL(extension: received.file.pathExtension.isEmpty ? "mov" : received.file.pathExtension)
            try FileManager.default.copyItem(at: received.file, to: destination)
            return PickedMovie(url: destination)
        }
    }
}

/// A picture from the photo library, copied into the imports folder.
struct PickedImage: Transferable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(contentType: .image) { image in
            SentTransferredFile(image.url)
        } importing: { received in
            let destination = MediaStorage.newURL(extension: received.file.pathExtension.isEmpty ? "jpg" : received.file.pathExtension)
            try FileManager.default.copyItem(at: received.file, to: destination)
            return PickedImage(url: destination)
        }
    }
}
