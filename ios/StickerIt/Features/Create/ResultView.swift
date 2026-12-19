import StickerKit
import SwiftUI

/// The finished sticker: listen to it, give it emoji and save it into a pack.
struct ResultView: View {
    let sticker: ComposedSticker
    let title: String?
    let preferredPackID: UUID?
    var onSaved: (UUID) -> Void

    @Environment(LibraryStore.self) private var library
    @AppStorage(SettingsKey.publisher) private var publisher = SettingsDefault.publisher

    @State private var emojis: [String] = []
    @State private var selectedPackID: UUID?
    @State private var newPackName = ""
    @State private var didChoosePack = false
    @State private var isSaving = false
    @State private var isExportingVideo = false
    @State private var errorMessage: String?
    @State private var notice: String?

    private var availablePacks: [StoredPack] {
        library.packs.filter { !$0.isFull }
    }

    var body: some View {
        Form {
            Section {
                StickerPlayerView(webp: sticker.webp, sound: sticker.sound)
                    .frame(maxWidth: 300)
                    .frame(maxWidth: .infinity)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 8, trailing: 0))

                HStack(spacing: 0) {
                    stat(title: "Durata", value: Format.seconds(Double(sticker.durationMs) / 1000))
                    Divider().frame(height: 28)
                    stat(title: "Immagine", value: Format.bytes(sticker.webp.count))
                    Divider().frame(height: 28)
                    stat(title: "Audio", value: sticker.sound.map { Format.bytes($0.count) } ?? "Nessuno")
                }
                .listRowInsets(EdgeInsets(top: 10, leading: 8, bottom: 10, trailing: 8))
            } footer: {
                FootnoteLabel(text: "Rispetta i limiti di WhatsApp: 512 × 512, al massimo 500 KB e 10 secondi.", symbol: "checkmark.circle")
            }

            Section {
                EmojiPicker(emojis: $emojis)
                    .padding(.vertical, 4)
            } header: {
                Text("Emoji")
            } footer: {
                Text("Servono a trovare lo sticker nella ricerca di WhatsApp. Facoltative, al massimo tre.")
            }

            Section("Pacchetto") {
                Picker("Salva in", selection: $selectedPackID) {
                    ForEach(availablePacks) { pack in
                        Text(pack.name).tag(Optional(pack.id))
                    }
                    Text("Nuovo pacchetto").tag(UUID?.none)
                }
                if selectedPackID == nil {
                    TextField("Nome del pacchetto", text: $newPackName)
                        .textInputAutocapitalization(.sentences)
                }
            }

            Section {
                Button {
                    exportVideo()
                } label: {
                    Label("Salva come video nelle Foto", systemImage: "square.and.arrow.down")
                }
                .disabled(isExportingVideo)
            } footer: {
                Text("Per mandarlo subito senza pacchetto: in una chat di WhatsApp apri gli sticker, tocca Crea sticker, scegli il video e attiva il suono.")
            }
        }
        .navigationTitle("Anteprima")
        .navigationBarTitleDisplayMode(.inline)
        .safeAreaInset(edge: .bottom) {
            Button(action: save) {
                PrimaryButtonLabel(title: "Salva nel pacchetto", symbol: "checkmark")
            }
            .primaryActionStyle()
            .disabled(isSaving)
            .padding(.horizontal, 20)
            .padding(.top, 10)
            .padding(.bottom, 6)
            .background(.bar)
        }
        .overlay {
            if isExportingVideo { BusyOverlay(title: "Creazione del video") }
        }
        .onAppear(perform: choosePack)
        .alert("Qualcosa non va", isPresented: Binding(get: { errorMessage != nil }, set: { if !$0 { errorMessage = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(errorMessage ?? "")
        }
        .alert("Fatto", isPresented: Binding(get: { notice != nil }, set: { if !$0 { notice = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(notice ?? "")
        }
    }

    private func stat(title: String, value: String) -> some View {
        VStack(spacing: 3) {
            Text(value)
                .font(.subheadline.weight(.semibold))
                .monospacedDigit()
            Text(title)
                .font(.caption)
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity)
    }

    private func choosePack() {
        guard !didChoosePack else { return }
        didChoosePack = true
        let candidates = availablePacks.map(\.id)
        if let preferredPackID, candidates.contains(preferredPackID) {
            selectedPackID = preferredPackID
        } else if let last = UserDefaults.standard.lastPackID, candidates.contains(last) {
            selectedPackID = last
        } else {
            selectedPackID = candidates.first
        }
        newPackName = library.suggestedPackName()
    }

    private func save() {
        isSaving = true
        defer { isSaving = false }
        do {
            let packID: UUID
            if let selectedPackID, library.pack(selectedPackID) != nil {
                packID = selectedPackID
            } else {
                packID = library.createPack(name: newPackName, publisher: publisher).id
            }
            try library.add(sticker, title: title, emojis: emojis, to: packID)
            UserDefaults.standard.lastPackID = packID
            onSaved(packID)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func exportVideo() {
        isExportingVideo = true
        let webp = sticker.webp
        let sound = sticker.sound
        Task {
            defer { isExportingVideo = false }
            do {
                let url = MediaStorage.newURL(extension: "mp4")
                try await NativeVideoExporter.export(webp: webp, sound: sound, to: url)
                try await PhotoLibrarySaver.saveVideo(at: url)
                try? FileManager.default.removeItem(at: url)
                notice = "Il video è nelle Foto. In WhatsApp: Sticker > Crea sticker > scegli il video > Suono."
            } catch {
                errorMessage = error.localizedDescription
            }
        }
    }
}
