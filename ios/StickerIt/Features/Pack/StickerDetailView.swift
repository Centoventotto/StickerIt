import StickerKit
import SwiftUI

struct StickerDetailView: View {
    let packID: UUID
    let stickerID: UUID

    @Environment(LibraryStore.self) private var library
    @Environment(\.dismiss) private var dismiss

    @State private var webp: Data?
    @State private var sound: Data?
    @State private var emojis: [String] = []
    @State private var didLoad = false
    @State private var isExporting = false
    @State private var confirmDelete = false
    @State private var notice: String?
    @State private var errorMessage: String?

    private var sticker: StoredSticker? {
        library.pack(packID)?.stickers.first { $0.id == stickerID }
    }

    private var otherPacks: [StoredPack] {
        library.packs.filter { $0.id != packID && !$0.isFull }
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Group {
                        if let webp {
                            StickerPlayerView(webp: webp, sound: sound)
                        } else {
                            StickerTile(corner: Theme.canvasCorner) { ProgressView() }
                        }
                    }
                    .frame(maxWidth: 280)
                    .frame(maxWidth: .infinity)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))
                } footer: {
                    if let sticker {
                        Text(details(sticker))
                            .frame(maxWidth: .infinity)
                            .multilineTextAlignment(.center)
                    }
                }

                Section {
                    EmojiPicker(emojis: $emojis)
                        .padding(.vertical, 4)
                } header: {
                    Text("Emoji")
                }

                Section {
                    Button {
                        library.setTray(stickerID, in: packID)
                        notice = "Questo sticker ora è l'icona del pacchetto."
                    } label: {
                        Label("Usa come icona del pacchetto", systemImage: "star")
                    }
                    .disabled(library.pack(packID)?.trayID == stickerID)

                    if !otherPacks.isEmpty {
                        Menu {
                            ForEach(otherPacks) { pack in
                                Button(pack.name) { move(to: pack.id) }
                            }
                        } label: {
                            Label("Sposta in un altro pacchetto", systemImage: "folder")
                        }
                    }

                    Button {
                        exportVideo()
                    } label: {
                        Label("Salva come video nelle Foto", systemImage: "square.and.arrow.down")
                    }
                    .disabled(webp == nil || isExporting)
                } footer: {
                    Text("Il video serve per l'editor di WhatsApp: Sticker > Crea sticker > scegli il video > Suono.")
                }

                Section {
                    Button(role: .destructive) {
                        confirmDelete = true
                    } label: {
                        Label("Elimina sticker", systemImage: "trash")
                    }
                }
            }
            .navigationTitle(sticker?.title ?? "Sticker")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Fine") { dismiss() }
                }
            }
            .overlay {
                if isExporting { BusyOverlay(title: "Creazione del video") }
            }
            .task { await load() }
            .onChange(of: emojis) { _, newValue in
                guard didLoad, let sticker, sticker.emojis != newValue else { return }
                library.updateEmojis(newValue, for: stickerID, in: packID)
            }
            .confirmationDialog("Eliminare lo sticker?", isPresented: $confirmDelete, titleVisibility: .visible) {
                Button("Elimina", role: .destructive) {
                    library.deleteSticker(stickerID, from: packID)
                    dismiss()
                }
            }
            .alert("Fatto", isPresented: Binding(get: { notice != nil }, set: { if !$0 { notice = nil } })) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(notice ?? "")
            }
            .alert("Qualcosa non va", isPresented: Binding(get: { errorMessage != nil }, set: { if !$0 { errorMessage = nil } })) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(errorMessage ?? "")
            }
        }
    }

    private func details(_ sticker: StoredSticker) -> String {
        var parts = [Format.seconds(Double(sticker.durationMs) / 1000), Format.bytes(sticker.imageBytes)]
        if sticker.hasSound {
            parts.append("audio \(Format.bytes(sticker.soundBytes))")
        } else {
            parts.append("senza audio")
        }
        return parts.joined(separator: " · ")
    }

    private func load() async {
        guard !didLoad else { return }
        emojis = sticker?.emojis ?? []
        let imageURL = library.imageURL(for: stickerID)
        let soundURL = library.soundURL(for: stickerID)
        let hasSound = sticker?.hasSound ?? false
        let loaded = await Task.detached(priority: .userInitiated) { () -> (Data?, Data?) in
            let image = try? Data(contentsOf: imageURL)
            var audio: Data?
            if hasSound { audio = try? Data(contentsOf: soundURL) }
            return (image, audio)
        }.value
        webp = loaded.0
        sound = loaded.1
        didLoad = true
        if webp == nil { errorMessage = LibraryError.missingFiles.localizedDescription }
    }

    private func move(to destination: UUID) {
        do {
            try library.moveSticker(stickerID, from: packID, to: destination)
            dismiss()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func exportVideo() {
        guard let webp else { return }
        isExporting = true
        let sound = self.sound
        Task {
            defer { isExporting = false }
            do {
                let url = MediaStorage.newURL(extension: "mp4")
                try await NativeVideoExporter.export(webp: webp, sound: sound, to: url)
                try await PhotoLibrarySaver.saveVideo(at: url)
                try? FileManager.default.removeItem(at: url)
                notice = "Il video è nelle Foto."
            } catch {
                errorMessage = error.localizedDescription
            }
        }
    }
}
