import Foundation
import Photos

enum PhotoLibraryError: LocalizedError {
    case denied
    case failed(String)

    var errorDescription: String? {
        switch self {
        case .denied:
            return "StickerIt non ha il permesso di salvare nelle Foto. Puoi darlo da Impostazioni > StickerIt > Foto."
        case .failed(let detail):
            return "Non sono riuscito a salvare il video nelle Foto (\(detail))."
        }
    }
}

enum PhotoLibrarySaver {
    static func saveVideo(at url: URL) async throws {
        let status = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
        guard status == .authorized || status == .limited else { throw PhotoLibraryError.denied }
        do {
            try await PHPhotoLibrary.shared().performChanges {
                let request = PHAssetCreationRequest.forAsset()
                request.addResource(with: .video, fileURL: url, options: nil)
            }
        } catch {
            throw PhotoLibraryError.failed(error.localizedDescription)
        }
    }
}
