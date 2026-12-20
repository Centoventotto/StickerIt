import Foundation
import Observation
import StickerKit
import UniformTypeIdentifiers

extension UTType {
    static let stickerItPack = UTType(exportedAs: "it.verogaming.stickerit.pack", conformingTo: .data)
}

enum PackImportError: LocalizedError {
    case tooLarge
    case badResponse(Int)

    var errorDescription: String? {
        switch self {
        case .tooLarge:
            return "Il pacchetto è troppo grande (più di 64 MB): non è un pacchetto creato con StickerIt."
        case .badResponse(let status):
            return "Il computer ha risposto con un errore (\(status)). Sul computer apri di nuovo Invia al telefono e riprova."
        }
    }
}

/// Packs from the Windows program are downloaded without following redirects: the pack has to come
/// from the computer the person confirmed, as on Android.
private final class RefuseRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest,
        completionHandler: @escaping (URLRequest?) -> Void
    ) {
        completionHandler(nil)
    }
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
    /// A pack link opened from outside, waiting for the person to confirm it.
    var pendingImport: URL?
    private(set) var isImporting = false

    /// Packs larger than this are refused (30 stickers with sounds stay far below).
    static let maxPackBytes: Int64 = 64 * 1024 * 1024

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

        // stickerit://import?url=http://192.168.1.20:8787/pacchetto.stickerit (from the Windows program).
        // Any web page can open such a link: only addresses of the local network are accepted, and
        // nothing is downloaded until the person confirms.
        guard url.scheme?.lowercased() == "stickerit" else { return }
        if url.host?.lowercased() == "import" {
            guard let value = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "url" })?.value,
                  let remote = URL(string: value),
                  let scheme = remote.scheme?.lowercased(), scheme == "http" || scheme == "https",
                  let host = remote.host(), Self.isLocalNetworkHost(host) else {
                message = AppMessage(
                    title: "Link non valido",
                    text: "StickerIt importa solo i pacchetti inviati dal programma per Windows sulla stessa rete Wi-Fi."
                )
                return
            }
            pendingImport = remote
        } else if url.host?.lowercased() == "new" {
            newSticker()
        }
    }

    /// Private IPv4 addresses and .local names: where the Windows program serves packs.
    nonisolated static func isLocalNetworkHost(_ host: String) -> Bool {
        if host.lowercased().hasSuffix(".local") { return true }
        let parts = host.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 4 else { return false }
        // Plain decimal only: "010.8.8.8" would pass as 10.x but the system reads it as octal 8.8.8.8.
        var octets: [Int] = []
        for part in parts {
            guard (1...3).contains(part.count),
                  part.allSatisfy({ ("0"..."9").contains($0) }),
                  part.count == 1 || part.first != "0",
                  let value = Int(part), value <= 255 else { return false }
            octets.append(value)
        }
        return octets[0] == 10 || (octets[0] == 172 && (16...31).contains(octets[1])) || (octets[0] == 192 && octets[1] == 168)
    }

    func importPack(from url: URL, library: LibraryStore) async {
        isImporting = true
        defer { isImporting = false }
        do {
            let data: Data
            if url.isFileURL {
                let scoped = url.startAccessingSecurityScopedResource()
                defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                if let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize, Int64(size) > Self.maxPackBytes {
                    throw PackImportError.tooLarge
                }
                data = try Data(contentsOf: url)
            } else {
                var request = URLRequest(url: url)
                request.timeoutInterval = 30
                let (bytes, response) = try await URLSession.shared.bytes(for: request, delegate: RefuseRedirects())
                if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
                    throw PackImportError.badResponse(http.statusCode)
                }
                if response.expectedContentLength > Self.maxPackBytes {
                    throw PackImportError.tooLarge
                }
                var body = Data()
                for try await byte in bytes {
                    body.append(byte)
                    if Int64(body.count) > Self.maxPackBytes { throw PackImportError.tooLarge }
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
