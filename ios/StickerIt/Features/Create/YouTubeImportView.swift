import SwiftUI

struct YouTubeImportView: View {
    var onMedia: (ImportedMedia) -> Void

    @AppStorage(SettingsKey.youTubeFallback) private var allowFallback = SettingsDefault.youTubeFallback
    @State private var link = ""
    @State private var visual: YouTubeImporter.Visual = .video
    @State private var task: Task<Void, Never>?
    @State private var progress: YouTubeImporter.Progress?
    @State private var errorMessage: String?
    @FocusState private var linkFocused: Bool

    private var isValid: Bool {
        YouTubeImporter.videoID(from: link) != nil
    }

    var body: some View {
        Form {
            Section {
                HStack(spacing: 10) {
                    TextField("https://youtu.be/…", text: $link)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .focused($linkFocused)
                        .submitLabel(.go)
                        .onSubmit(start)
                    if link.isEmpty {
                        PasteButton(payloadType: String.self) { strings in
                            if let first = strings.first { link = first }
                        }
                        .labelStyle(.titleOnly)
                        .buttonBorderShape(.capsule)
                    } else {
                        Button {
                            link = ""
                        } label: {
                            Image(systemName: "xmark.circle.fill")
                                .foregroundStyle(.tertiary)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Cancella")
                    }
                }
            } header: {
                Text("Link del video")
            } footer: {
                if !link.isEmpty && !isValid {
                    Text("Il link non sembra di YouTube.")
                        .foregroundStyle(.red)
                }
            }

            Section {
                Picker("Immagine dello sticker", selection: $visual) {
                    ForEach(YouTubeImporter.Visual.allCases) { Text($0.title).tag($0) }
                }
                .pickerStyle(.segmented)
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
            } header: {
                Text("Immagine")
            } footer: {
                Text(visual == .video
                     ? "Scarica audio e video: lo sticker mostra la parte del video che scegli."
                     : "Scarica solo l'audio e usa la copertina del video come immagine. Più veloce.")
            }

            Section {
                FootnoteLabel(
                    text: "Il download avviene direttamente sul tuo iPhone. Usa video di cui hai i diritti o per uso personale.",
                    symbol: "lock"
                )
            }
        }
        .navigationTitle("YouTube")
        .navigationBarTitleDisplayMode(.inline)
        .safeAreaInset(edge: .bottom) {
            Button(action: start) {
                PrimaryButtonLabel(title: "Scarica", symbol: "arrow.down")
            }
            .primaryActionStyle()
            .disabled(!isValid || task != nil)
            .padding(.horizontal, 20)
            .padding(.vertical, 10)
            .background(.bar)
        }
        .overlay {
            if let progress {
                BusyOverlay(
                    title: progress.message,
                    detail: progress.fraction.map { "\(Int($0 * 100))%" },
                    fraction: progress.fraction,
                    onCancel: cancel
                )
            }
        }
        .onDisappear(perform: cancel)
        .alert("Download non riuscito", isPresented: Binding(get: { errorMessage != nil }, set: { if !$0 { errorMessage = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(errorMessage ?? "")
        }
    }

    private func start() {
        guard isValid, task == nil else { return }
        linkFocused = false
        let link = self.link
        let visual = self.visual
        let fallback = allowFallback
        progress = YouTubeImporter.Progress(message: "Lettura del video", fraction: nil)
        task = Task {
            defer {
                task = nil
                progress = nil
            }
            do {
                let media = try await YouTubeImporter.load(link: link, visual: visual, allowRemoteFallback: fallback) { update in
                    Task { @MainActor in
                        if self.task != nil { progress = update }
                    }
                }
                try Task.checkCancellation()
                onMedia(media)
            } catch is CancellationError {
            } catch let error as URLError where error.code == .cancelled {
            } catch {
                errorMessage = error.localizedDescription
            }
        }
    }

    private func cancel() {
        task?.cancel()
        task = nil
        progress = nil
    }
}
