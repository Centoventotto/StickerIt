import StickerKit
import SwiftUI

struct PackDetailView: View {
    let packID: UUID

    @Environment(LibraryStore.self) private var library
    @Environment(AppRouter.self) private var router

    @State private var selectedSticker: StoredSticker?
    @State private var isRenaming = false
    @State private var editName = ""
    @State private var editPublisher = ""
    @State private var sharedFile: SharedFile?
    @State private var isWorking = false
    @State private var confirmDelete = false
    @State private var errorMessage: String?
    @State private var whatsAppMissing = false

    private let columns = Array(repeating: GridItem(.flexible(), spacing: 12), count: 3)

    var body: some View {
        if let pack = library.pack(packID) {
            content(pack)
        } else {
            ContentUnavailableView("Pacchetto eliminato", systemImage: "trash")
        }
    }

    private func content(_ pack: StoredPack) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                header(pack)
                whatsAppCard(pack)
                stickerGrid(pack)
            }
            .padding(20)
        }
        .background(Color(.systemGroupedBackground))
        .navigationTitle(pack.name)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Button {
                        editName = pack.name
                        editPublisher = pack.publisher
                        isRenaming = true
                    } label: {
                        Label("Rinomina", systemImage: "pencil")
                    }
                    Button {
                        exportPack()
                    } label: {
                        Label("Esporta pacchetto", systemImage: "square.and.arrow.up")
                    }
                    .disabled(pack.stickers.isEmpty)
                    Divider()
                    Button(role: .destructive) {
                        confirmDelete = true
                    } label: {
                        Label("Elimina pacchetto", systemImage: "trash")
                    }
                } label: {
                    Image(systemName: "ellipsis.circle")
                }
                .accessibilityLabel("Altre azioni")
            }
        }
        .overlay {
            if isWorking { BusyOverlay(title: "Preparazione") }
        }
        .sheet(item: $selectedSticker) { sticker in
            StickerDetailView(packID: packID, stickerID: sticker.id)
                .environment(library)
        }
        .sheet(item: $sharedFile) { file in
            ShareSheet(items: [file.url])
                .presentationDetents([.medium, .large])
        }
        .alert("Rinomina il pacchetto", isPresented: $isRenaming) {
            TextField("Nome", text: $editName)
            TextField("Autore", text: $editPublisher)
            Button("Annulla", role: .cancel) {}
            Button("Salva") { library.updatePack(packID, name: editName, publisher: editPublisher) }
        } message: {
            Text("Nome e autore compaiono in WhatsApp.")
        }
        .confirmationDialog("Eliminare il pacchetto?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Elimina pacchetto", role: .destructive) {
                router.path.removeAll()
                library.deletePack(packID)
            }
        } message: {
            Text("Gli sticker già aggiunti a WhatsApp restano su WhatsApp.")
        }
        .alert("Qualcosa non va", isPresented: Binding(get: { errorMessage != nil }, set: { if !$0 { errorMessage = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(errorMessage ?? "")
        }
        .alert("WhatsApp non è installato", isPresented: $whatsAppMissing) {
            Button("OK", role: .cancel) {}
        } message: {
            Text("Installa WhatsApp, oppure esporta il pacchetto per usarlo su un altro dispositivo.")
        }
    }

    // MARK: - Sections

    private func header(_ pack: StoredPack) -> some View {
        HStack(spacing: 16) {
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .fill(Theme.groupedCard)
                .frame(width: 76, height: 76)
                .overlay {
                    if let tray = pack.trayID {
                        StickerThumbnail(url: library.thumbnailURL(for: tray))
                            .padding(7)
                    } else {
                        Image(systemName: "square.dashed")
                            .font(.title2)
                            .foregroundStyle(.tertiary)
                    }
                }
            VStack(alignment: .leading, spacing: 4) {
                Text(pack.name)
                    .font(.title3.weight(.semibold))
                    .lineLimit(2)
                Text(pack.publisher)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                Text("\(pack.stickers.count) di \(StickerLimits.maxStickersPerPack) sticker · \(pack.soundCount) con audio")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
        }
    }

    private func whatsAppCard(_ pack: StoredPack) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Button {
                sendToWhatsApp()
            } label: {
                PrimaryButtonLabel(
                    title: pack.whatsAppState == .notSent ? "Aggiungi a WhatsApp" : "Aggiorna su WhatsApp",
                    symbol: "arrow.up.forward.app"
                )
            }
            .primaryActionStyle()
            .disabled(!pack.isReadyForWhatsApp || isWorking)

            Group {
                if pack.missingForWhatsApp > 0 {
                    FootnoteLabel(
                        text: pack.missingForWhatsApp == 1
                            ? "WhatsApp vuole almeno 3 sticker per pacchetto: ne manca 1."
                            : "WhatsApp vuole almeno 3 sticker per pacchetto: ne mancano \(pack.missingForWhatsApp).",
                        symbol: "info.circle"
                    )
                } else {
                    switch pack.whatsAppState {
                    case .notSent:
                        FootnoteLabel(text: "WhatsApp si apre e ti chiede di confermare. Per i suoni serve la versione \(StickerLimits.minimumWhatsAppVersionForSounds) o successiva.", symbol: "info.circle")
                    case .upToDate:
                        FootnoteLabel(text: "Il pacchetto è su WhatsApp. Se lo modifichi, invialo di nuovo per aggiornarlo.", symbol: "checkmark.circle")
                    case .changed:
                        FootnoteLabel(text: "Hai fatto modifiche dopo l'ultimo invio: invialo di nuovo per aggiornarlo su WhatsApp.", symbol: "arrow.triangle.2.circlepath")
                    }
                }
            }
        }
        .padding(16)
        .background(Theme.groupedCard, in: RoundedRectangle(cornerRadius: Theme.cardCorner, style: .continuous))
    }

    private func stickerGrid(_ pack: StoredPack) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Sticker")
                .font(.headline)
            LazyVGrid(columns: columns, spacing: 12) {
                ForEach(pack.stickers) { sticker in
                    Button {
                        selectedSticker = sticker
                    } label: {
                        StickerCell(sticker: sticker, isTray: sticker.id == pack.trayID)
                    }
                    .buttonStyle(.plain)
                    .contextMenu {
                        Button {
                            library.setTray(sticker.id, in: packID)
                        } label: {
                            Label("Usa come icona", systemImage: "star")
                        }
                        Button(role: .destructive) {
                            library.deleteSticker(sticker.id, from: packID)
                        } label: {
                            Label("Elimina", systemImage: "trash")
                        }
                    }
                }
                if !pack.isFull {
                    Button {
                        router.newSticker(in: packID)
                    } label: {
                        RoundedRectangle(cornerRadius: Theme.tileCorner, style: .continuous)
                            .strokeBorder(Color.accentColor.opacity(0.5), style: StrokeStyle(lineWidth: 1.5, dash: [5, 4]))
                            .aspectRatio(1, contentMode: .fit)
                            .overlay {
                                VStack(spacing: 6) {
                                    Image(systemName: "plus")
                                        .font(.title3.weight(.semibold))
                                    Text("Nuovo")
                                        .font(.caption.weight(.medium))
                                }
                                .foregroundStyle(Color.accentColor)
                            }
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Nuovo sticker")
                }
            }
        }
    }

    // MARK: - Actions

    private func sendToWhatsApp() {
        guard WhatsAppBridge.isInstalled else {
            whatsAppMissing = true
            return
        }
        isWorking = true
        Task {
            defer { isWorking = false }
            do {
                let payload = try await library.whatsAppPayload(for: packID)
                if WhatsAppBridge.send(payload: payload) {
                    library.markSent(packID)
                } else {
                    whatsAppMissing = true
                }
            } catch {
                errorMessage = error.localizedDescription
            }
        }
    }

    private func exportPack() {
        isWorking = true
        Task {
            defer { isWorking = false }
            do {
                let url = try await library.exportFile(for: packID)
                sharedFile = SharedFile(url: url)
            } catch {
                errorMessage = error.localizedDescription
            }
        }
    }
}

private struct StickerCell: View {
    let sticker: StoredSticker
    let isTray: Bool
    @Environment(LibraryStore.self) private var library

    var body: some View {
        RoundedRectangle(cornerRadius: Theme.tileCorner, style: .continuous)
            .fill(Theme.groupedCard)
            .aspectRatio(1, contentMode: .fit)
            .overlay {
                StickerThumbnail(url: library.thumbnailURL(for: sticker.id))
                    .padding(8)
            }
            .overlay(alignment: .bottomLeading) {
                Text(Format.seconds(Double(sticker.durationMs) / 1000))
                    .font(.caption2.weight(.semibold))
                    .monospacedDigit()
                    .padding(.horizontal, 6)
                    .padding(.vertical, 3)
                    .background(.ultraThinMaterial, in: Capsule())
                    .padding(6)
            }
            .overlay(alignment: .topTrailing) {
                HStack(spacing: 4) {
                    if isTray {
                        Image(systemName: "star.fill")
                            .accessibilityLabel("Icona del pacchetto")
                    }
                    if sticker.hasSound {
                        Image(systemName: "speaker.wave.2.fill")
                            .accessibilityLabel("Con audio")
                    }
                }
                .font(.caption2.weight(.semibold))
                .foregroundStyle(.secondary)
                .padding(8)
            }
            .contentShape(RoundedRectangle(cornerRadius: Theme.tileCorner, style: .continuous))
            .accessibilityElement(children: .combine)
    }
}
