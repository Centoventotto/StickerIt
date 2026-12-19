import PhotosUI
import StickerKit
import SwiftUI
import UniformTypeIdentifiers

/// First step of a new sticker: where the sound and the picture come from.
struct SourcePickerView: View {
    var onMedia: (ImportedMedia) -> Void
    var onYouTube: () -> Void
    var onCancel: () -> Void

    @State private var videoItem: PhotosPickerItem?
    @State private var photoItem: PhotosPickerItem?
    @State private var isPickingFile = false
    @State private var isLoading = false
    @State private var errorMessage: String?

    var body: some View {
        List {
            Section {
                PhotosPicker(selection: $videoItem, matching: .videos) {
                    SourceRow(symbol: "video.fill", tint: Color(red: 0.94, green: 0.31, blue: 0.22),
                              title: "Video dalla libreria", detail: "Registrazioni e video salvati sull'iPhone")
                }
                Button {
                    onYouTube()
                } label: {
                    SourceRow(symbol: "play.rectangle.fill", tint: Color(red: 0.86, green: 0.16, blue: 0.16),
                              title: "Link di YouTube", detail: "Incolla il link di un video o di uno Short")
                }
                Button {
                    isPickingFile = true
                } label: {
                    SourceRow(symbol: "folder.fill", tint: Color(red: 0.20, green: 0.48, blue: 0.95),
                              title: "File", detail: "MP3, M4A, WAV, MP4, MOV e immagini da File")
                }
                PhotosPicker(selection: $photoItem, matching: .images) {
                    SourceRow(symbol: "photo.fill", tint: Color(red: 0.18, green: 0.65, blue: 0.45),
                              title: "Foto", detail: "Un'immagine, a cui puoi aggiungere un audio")
                }
            } footer: {
                Text("Puoi anche aprire un video o un audio da un'altra app con Condividi e poi StickerIt.")
            }
        }
        .navigationTitle("Nuovo sticker")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("Annulla", action: onCancel)
            }
        }
        .overlay {
            if isLoading { BusyOverlay(title: "Importazione") }
        }
        .onChange(of: videoItem) { loadVideo() }
        .onChange(of: photoItem) { loadPhoto() }
        .fileImporter(isPresented: $isPickingFile, allowedContentTypes: [.audio, .movie, .image]) { result in
            loadFile(result)
        }
        .alert("Non riesco ad aprire il file", isPresented: Binding(get: { errorMessage != nil }, set: { if !$0 { errorMessage = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(errorMessage ?? "")
        }
    }

    private func loadVideo() {
        guard let item = videoItem else { return }
        videoItem = nil
        Task {
            isLoading = true
            defer { isLoading = false }
            do {
                guard let movie = try await item.loadTransferable(type: PickedMovie.self) else { return }
                onMedia(ImportedMedia(audioURL: movie.url, videoURL: movie.url, imageURL: nil, title: nil))
            } catch {
                errorMessage = error.localizedDescription
            }
        }
    }

    private func loadPhoto() {
        guard let item = photoItem else { return }
        photoItem = nil
        Task {
            isLoading = true
            defer { isLoading = false }
            do {
                guard let image = try await item.loadTransferable(type: PickedImage.self) else { return }
                onMedia(ImportedMedia(audioURL: nil, videoURL: nil, imageURL: image.url, title: nil))
            } catch {
                errorMessage = error.localizedDescription
            }
        }
    }

    private func loadFile(_ result: Result<URL, Error>) {
        switch result {
        case .success(let url):
            do {
                let copy = try MediaStorage.copyIn(url)
                guard let media = MediaStorage.media(for: copy, title: url.deletingPathExtension().lastPathComponent) else {
                    errorMessage = "Questo tipo di file non è supportato."
                    return
                }
                onMedia(media)
            } catch {
                errorMessage = error.localizedDescription
            }
        case .failure(let error):
            errorMessage = error.localizedDescription
        }
    }
}

private struct SourceRow: View {
    let symbol: String
    let tint: Color
    let title: String
    let detail: String

    var body: some View {
        HStack(spacing: 14) {
            IconBadge(symbol: symbol, tint: tint, size: 38)
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.body.weight(.medium))
                    .foregroundStyle(.primary)
                Text(detail)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
            Image(systemName: "chevron.right")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(.tertiary)
        }
        .padding(.vertical, 6)
        .contentShape(Rectangle())
    }
}
