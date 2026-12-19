import StickerKit
import SwiftUI
import UniformTypeIdentifiers

struct LibraryView: View {
    @Environment(LibraryStore.self) private var library
    @Environment(AppRouter.self) private var router
    @AppStorage(SettingsKey.publisher) private var publisher = SettingsDefault.publisher

    @State private var showingSettings = false
    @State private var isNamingPack = false
    @State private var newPackName = ""
    @State private var isPickingPackFile = false
    @State private var packToDelete: StoredPack?

    var body: some View {
        Group {
            if !library.isLoaded {
                ProgressView()
            } else if library.packs.isEmpty {
                emptyState
            } else {
                packList
            }
        }
        .navigationTitle("StickerIt")
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button {
                    showingSettings = true
                } label: {
                    Image(systemName: "gearshape")
                }
                .accessibilityLabel("Impostazioni")
            }
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Button {
                        router.newSticker()
                    } label: {
                        Label("Nuovo sticker", systemImage: "plus")
                    }
                    Button {
                        newPackName = library.suggestedPackName()
                        isNamingPack = true
                    } label: {
                        Label("Nuovo pacchetto", systemImage: "square.stack")
                    }
                    Divider()
                    Button {
                        isPickingPackFile = true
                    } label: {
                        Label("Importa un pacchetto", systemImage: "square.and.arrow.down")
                    }
                } label: {
                    Image(systemName: "plus")
                }
                .accessibilityLabel("Aggiungi")
            }
        }
        .safeAreaInset(edge: .bottom) {
            if !library.packs.isEmpty {
                Button {
                    router.newSticker()
                } label: {
                    PrimaryButtonLabel(title: "Nuovo sticker", symbol: "plus")
                }
                .primaryActionStyle()
                .padding(.horizontal, 20)
                .padding(.vertical, 10)
                .background(.bar)
            }
        }
        .sheet(isPresented: $showingSettings) {
            NavigationStack {
                SettingsView()
            }
        }
        .alert("Nuovo pacchetto", isPresented: $isNamingPack) {
            TextField("Nome", text: $newPackName)
            Button("Annulla", role: .cancel) {}
            Button("Crea") {
                let pack = library.createPack(name: newPackName, publisher: publisher)
                router.path = [pack.id]
            }
        } message: {
            Text("Un pacchetto di WhatsApp contiene da 3 a 30 sticker.")
        }
        .fileImporter(isPresented: $isPickingPackFile, allowedContentTypes: [.stickerItPack, .json, .data]) { result in
            if case .success(let url) = result {
                Task { await router.importPack(from: url, library: library) }
            }
        }
        .confirmationDialog(
            "Eliminare \"\(packToDelete?.name ?? "")\"?",
            isPresented: Binding(get: { packToDelete != nil }, set: { if !$0 { packToDelete = nil } }),
            titleVisibility: .visible
        ) {
            Button("Elimina pacchetto", role: .destructive) {
                if let pack = packToDelete { library.deletePack(pack.id) }
                packToDelete = nil
            }
        } message: {
            Text("Gli sticker vengono eliminati da StickerIt. Quelli già aggiunti a WhatsApp restano su WhatsApp.")
        }
    }

    private var emptyState: some View {
        ContentUnavailableView {
            Label("Nessuno sticker", systemImage: "waveform")
        } description: {
            Text("Crea sticker con l'audio da un video, una canzone o un link di YouTube, poi aggiungili a WhatsApp.")
        } actions: {
            Button {
                router.newSticker()
            } label: {
                Text("Crea il primo sticker")
                    .fontWeight(.semibold)
                    .padding(.horizontal, 6)
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            .buttonBorderShape(.roundedRectangle(radius: 14))
        }
    }

    private var packList: some View {
        List {
            Section {
                ForEach(library.packs) { pack in
                    NavigationLink(value: pack.id) {
                        PackRow(pack: pack)
                    }
                    .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                        Button(role: .destructive) {
                            packToDelete = pack
                        } label: {
                            Label("Elimina", systemImage: "trash")
                        }
                    }
                }
            } footer: {
                Text("Gli sticker con suono richiedono WhatsApp \(StickerLimits.minimumWhatsAppVersionForSounds) o successivo.")
            }
        }
        .listStyle(.insetGrouped)
    }
}

private struct PackRow: View {
    let pack: StoredPack
    @Environment(LibraryStore.self) private var library

    var body: some View {
        HStack(spacing: 14) {
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .fill(Theme.tileBackground)
                .frame(width: 58, height: 58)
                .overlay {
                    if let tray = pack.trayID {
                        StickerThumbnail(url: library.thumbnailURL(for: tray))
                            .padding(5)
                    } else {
                        Image(systemName: "square.dashed")
                            .font(.title3)
                            .foregroundStyle(.tertiary)
                    }
                }

            VStack(alignment: .leading, spacing: 3) {
                Text(pack.name)
                    .font(.headline)
                    .lineLimit(1)
                Text(subtitle)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }

            Spacer(minLength: 0)

            switch pack.whatsAppState {
            case .upToDate:
                Image(systemName: "checkmark.circle.fill")
                    .foregroundStyle(.green)
                    .accessibilityLabel("Su WhatsApp")
            case .changed:
                Text("Da aggiornare")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(Color.accentColor)
            case .notSent:
                EmptyView()
            }
        }
        .padding(.vertical, 4)
    }

    private var subtitle: String {
        if pack.stickers.isEmpty { return "Vuoto" }
        if pack.missingForWhatsApp > 0 {
            return "\(Format.stickerCount(pack.stickers.count)) · ne mancano \(pack.missingForWhatsApp) per WhatsApp"
        }
        return "\(Format.stickerCount(pack.stickers.count)) · \(pack.soundCount) con audio"
    }
}
