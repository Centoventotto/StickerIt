import Foundation
import Observation
import StickerKit
import UniformTypeIdentifiers

extension UTType {
    static let stickerItPack = UTType(exportedAs: "it.verogaming.stickerit.pack", conformingTo: .data)
}

struct AppMessage: Identifiable {
    let id = UUID()
    var title: String
    var text: String
}

/// Navigation of the main window, and files or links opened from other apps.
@MainActor
@Observable
final class AppRouter {
    var path: [UUID] = []
    var createRequest: CreateRequest?
    var message: AppMessage?
    private(set) var isImporting = false

    func newSticker(in packID: UUID? = nil) {
        createRequest = CreateRequest(media: nil, packID: packID)
    }

    func handle(_ url: URL, library: LibraryStore) {
        if url.isFileURL {
            if url.pathExtension.lowercased() == StickerPackFile.fileExtension {
                Task { await importPack(from: url, library: library) }
                return
            }
            do {
                let copy = try MediaStorage.copyIn(url)
                guard let media = MediaStorage.media(for: copy, title: url.deletingPathExtension().lastPathComponent) else {
                    message = AppMessage(title: "File non supportato", text: "StickerIt apre video, audio, immagini e pacchetti .stickerit.")
                    return
                }
                createRequest = CreateRequest(media: media, packID: nil)
            } catch {
                message = AppMessage(title: "Non riesco ad aprire il file", text: error.localizedDescription)
            }
            return
        }

        // stickerit://import?url=http://192.168.1.20:8787/pacchetto.stickerit (from the Windows program)
        guard url.scheme?.lowercased() == "stickerit" else { return }
        if url.host?.lowercased() == "import",
           let value = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "url" })?.value,
           let remote = URL(string: value),
           let scheme = remote.scheme?.lowercased(), scheme == "http" || scheme == "https" {
            Task { await importPack(from: remote, library: library) }
        } else if url.host?.lowercased() == "new" {
            newSticker()
        }
    }

    func importPack(from url: URL, library: LibraryStore) async {
        isImporting = true
        defer { isImporting = false }
        do {
            let data: Data
            if url.isFileURL {
                let scoped = url.startAccessingSecurityScopedResource()
                defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                data = try Data(contentsOf: url)
            } else {
                var request = URLRequest(url: url)
                request.timeoutInterval = 30
                let (body, response) = try await URLSession.shared.data(for: request)
                if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
                    throw DownloadError.badResponse(http.statusCode)
                }
                data = body
            }
            let file = try StickerPackFile.decode(data)
            let result = try await library.importFile(file)
            path = [result.pack.id]
            var text = "\(Format.stickerCount(result.imported)) in \"\(result.pack.name)\"."
            if result.skipped > 0 {
                text += " \(result.skipped) non rispettavano i limiti di WhatsApp e sono stati saltati."
            }
            message = AppMessage(title: "Pacchetto importato", text: text)
        } catch {
            message = AppMessage(title: "Importazione non riuscita", text: error.localizedDescription)
        }
    }
}
