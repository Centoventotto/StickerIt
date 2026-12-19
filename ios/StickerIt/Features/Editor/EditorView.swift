import PhotosUI
import StickerKit
import SwiftUI
import UniformTypeIdentifiers

struct EditorView: View {
    @Bindable var model: EditorModel
    var onComposed: (ComposedSticker) -> Void

    @State private var errorMessage: String?
    @State private var photoItem: PhotosPickerItem?
    @State private var videoItem: PhotosPickerItem?
    @State private var isPickingAudio = false
    @State private var isImportingMedia = false

    var body: some View {
        VStack(spacing: 0) {
            canvas
                .padding(.horizontal, 20)
                .padding(.top, 8)
                .frame(maxHeight: .infinity)

            transport
                .padding(.horizontal, 20)
                .padding(.vertical, 8)

            if model.hasTimeline {
                timeline
                    .padding(.horizontal, 12)
                    .padding(.bottom, 10)
            }

            Divider()

            ScrollView {
                toolPanel
                    .padding(.horizontal, 20)
                    .padding(.vertical, 14)
            }
            .frame(height: 176)
            .scrollBounceBehavior(.basedOnSize)

            toolBar
        }
        .background(Color(.systemBackground))
        .navigationTitle(model.title ?? "Modifica")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("Avanti", action: compose)
                    .fontWeight(.semibold)
                    .disabled(!model.canCompose || model.isComposing)
            }
        }
        .overlay {
            if model.isComposing {
                BusyOverlay(
                    title: "Creazione dello sticker",
                    detail: "\(model.composeStage) · \(Int(model.composeFraction * 100))%",
                    fraction: model.composeFraction,
                    onCancel: { model.cancelComposition() }
                )
            } else if isImportingMedia {
                BusyOverlay(title: "Importazione")
            }
        }
        .animation(.easeInOut(duration: 0.2), value: model.isComposing)
        .task { await model.load() }
        .onChange(of: model.previewKey) { model.requestPreview() }
        .onDisappear { model.stopPlayback() }
        .onChange(of: photoItem) { importPhoto() }
        .onChange(of: videoItem) { importVideo() }
        .fileImporter(isPresented: $isPickingAudio, allowedContentTypes: [.audio, .movie]) { result in
            importAudio(result)
        }
        .alert("Qualcosa non va", isPresented: errorBinding) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(errorMessage ?? model.lastActionError ?? "")
        }
    }

    private var errorBinding: Binding<Bool> {
        Binding(
            get: { errorMessage != nil || model.lastActionError != nil },
            set: { shown in
                if !shown {
                    errorMessage = nil
                    model.lastActionError = nil
                }
            }
        )
    }

    // MARK: - Canvas

    private var canvas: some View {
        GeometryReader { geometry in
            let side = min(geometry.size.width, geometry.size.height)
            ZStack {
                RoundedRectangle(cornerRadius: Theme.canvasCorner, style: .continuous)
                    .fill(Theme.tileBackground)

                if let image = model.previewImage {
                    Image(decorative: image, scale: 1)
                        .resizable()
                        .interpolation(.high)
                        .scaledToFit()
                        .padding(side * 0.05)
                }

                if let error = model.loadError, model.previewImage == nil {
                    VStack(spacing: 8) {
                        Image(systemName: "exclamationmark.triangle")
                            .font(.title2)
                        Text(error)
                            .font(.subheadline)
                            .multilineTextAlignment(.center)
                    }
                    .foregroundStyle(.secondary)
                    .padding(24)
                } else if model.isLoading && model.previewImage == nil {
                    ProgressView()
                }
            }
            .frame(width: side, height: side)
            .contentShape(Rectangle())
            .gesture(cropDrag(side: side * 0.9), including: model.allowsCropping ? .all : .none)
            .simultaneousGesture(cropZoom, including: model.allowsCropping ? .all : .none)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .accessibilityElement()
            .accessibilityLabel("Anteprima dello sticker")
            .accessibilityAddTraits(.isImage)
        }
    }

    private func cropDrag(side: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 1)
            .onChanged { value in
                model.cropGestureChanged(translation: value.translation, canvasSide: side)
            }
            .onEnded { _ in model.cropGestureEnded() }
    }

    private var cropZoom: some Gesture {
        MagnifyGesture()
            .onChanged { value in model.zoomGestureChanged(magnification: value.magnification) }
            .onEnded { _ in model.cropGestureEnded() }
    }

    // MARK: - Transport

    private var transport: some View {
        HStack(spacing: 14) {
            Button {
                model.togglePlayback()
            } label: {
                Image(systemName: model.isPlaying ? "stop.fill" : "play.fill")
                    .font(.system(size: 17, weight: .semibold))
                    .frame(width: 44, height: 44)
                    .background(Color.accentColor.opacity(0.14), in: Circle())
            }
            .buttonStyle(.plain)
            .foregroundStyle(Color.accentColor)
            .disabled(!model.canCompose)
            .accessibilityLabel(model.isPlaying ? "Ferma" : "Riproduci")

            VStack(alignment: .leading, spacing: 2) {
                if model.hasTimeline {
                    Text("\(Format.clock(model.recipe.start)) – \(Format.clock(model.recipe.start + model.finalRecipe.duration))")
                        .font(.subheadline.weight(.medium))
                        .monospacedDigit()
                }
                Text(transportDetail)
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
        }
    }

    private var transportDetail: String {
        var parts = [Format.seconds(model.finalRecipe.duration)]
        if !model.hasAudio {
            parts.append("senza audio")
        } else if !model.recipe.includeSound {
            parts.append("audio escluso")
        }
        return parts.joined(separator: " · ")
    }

    // MARK: - Timeline

    private var timeline: some View {
        VStack(spacing: 8) {
            WaveformTimeline(
                waveform: model.waveform,
                totalDuration: model.timelineDuration,
                start: $model.recipe.start,
                duration: model.finalRecipe.duration,
                playhead: model.playhead,
                onEditingChanged: { model.timelineEditing($0) }
            )
            .frame(height: 64)

            if model.timelineDuration > model.finalRecipe.duration * 1.5 {
                WaveformOverview(
                    waveform: model.waveform,
                    totalDuration: model.timelineDuration,
                    start: $model.recipe.start,
                    duration: model.finalRecipe.duration,
                    onEditingChanged: { model.timelineEditing($0) }
                )
                .frame(height: 22)
                .padding(.horizontal, 10)
            }
        }
    }

    // MARK: - Tools

    private var toolBar: some View {
        HStack(spacing: 0) {
            ForEach(EditorTool.allCases) { tool in
                Button {
                    model.tool = tool
                } label: {
                    VStack(spacing: 4) {
                        Image(systemName: tool.symbol)
                            .font(.system(size: 18, weight: .medium))
                            .frame(height: 22)
                        Text(tool.title)
                            .font(.caption2.weight(.medium))
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 8)
                    .foregroundStyle(model.tool == tool ? Color.accentColor : Color.secondary)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(model.tool == tool ? .isSelected : [])
            }
        }
        .padding(.horizontal, 6)
        .background(.bar)
        .overlay(alignment: .top) { Divider() }
    }

    @ViewBuilder
    private var toolPanel: some View {
        switch model.tool {
        case .trim: trimPanel
        case .shape: shapePanel
        case .text: textPanel
        case .sound: soundPanel
        case .picture: picturePanel
        }
    }

    private var trimPanel: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Durata")
                Spacer()
                Text(Format.seconds(model.finalRecipe.duration))
                    .monospacedDigit()
                    .foregroundStyle(.secondary)
            }
            Slider(
                value: Binding(get: { model.finalRecipe.duration }, set: { model.setDuration($0) }),
                in: StickerLimits.minClipDuration...max(StickerLimits.minClipDuration + 0.1, model.maxClipDuration),
                step: 0.1
            )
            HStack(spacing: 8) {
                ForEach([3.0, 5.0, 10.0].filter { $0 <= model.maxClipDuration + 0.01 }, id: \.self) { value in
                    Button(Format.seconds(value)) { model.setDuration(value) }
                        .buttonStyle(.bordered)
                        .controlSize(.small)
                        .tint(abs(model.finalRecipe.duration - value) < 0.05 ? .accentColor : .secondary)
                }
                Spacer()
                if model.hasTimeline {
                    Button { model.nudgeStart(by: -0.1) } label: { Image(systemName: "backward.frame") }
                        .accessibilityLabel("Sposta indietro di un decimo di secondo")
                    Button { model.nudgeStart(by: 0.1) } label: { Image(systemName: "forward.frame") }
                        .accessibilityLabel("Sposta avanti di un decimo di secondo")
                }
            }
            .buttonStyle(.bordered)
            .controlSize(.small)

            if model.videoHasOwnTimeline {
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Text("Inizio del video")
                        Spacer()
                        Text(Format.clock(model.recipe.visualStart))
                            .monospacedDigit()
                            .foregroundStyle(.secondary)
                    }
                    Slider(value: $model.recipe.visualStart, in: 0...max(0.1, model.videoDuration - 0.1))
                }
            }

            if !model.hasTimeline {
                FootnoteLabel(text: "Senza audio la durata decide quanto dura l'animazione.", symbol: "info.circle")
            } else if model.recipe.includeSound && model.finalRecipe.duration > StickerLimits.nativeEditorSoundSeconds {
                FootnoteLabel(text: "Nei pacchetti il suono dura fino a 10 secondi.", symbol: "info.circle")
            }
        }
    }

    private var shapePanel: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 8) {
                ForEach(StickerShape.allCases, id: \.self) { shape in
                    let selected = model.recipe.style.shape == shape
                    Button {
                        model.recipe.style.shape = shape
                    } label: {
                        VStack(spacing: 6) {
                            Image(systemName: shape.symbol)
                                .font(.system(size: 20))
                                .frame(height: 24)
                            Text(shape.title)
                                .font(.caption)
                                .lineLimit(1)
                                .minimumScaleFactor(0.8)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 10)
                        .foregroundStyle(selected ? Color.accentColor : Color.primary)
                        .background(
                            RoundedRectangle(cornerRadius: 12, style: .continuous)
                                .fill(selected ? Color.accentColor.opacity(0.12) : Theme.tileBackground)
                        )
                        .overlay(
                            RoundedRectangle(cornerRadius: 12, style: .continuous)
                                .strokeBorder(selected ? Color.accentColor : Color.clear, lineWidth: 1.5)
                        )
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(selected ? .isSelected : [])
                }
            }

            Toggle("Bordo bianco", isOn: $model.recipe.style.outline)

            if model.allowsCropping {
                HStack {
                    FootnoteLabel(text: "Trascina e pizzica l'anteprima per inquadrare.", symbol: "hand.draw")
                    Spacer()
                    Button("Centra") { model.resetCrop() }
                        .controlSize(.small)
                        .buttonStyle(.bordered)
                }
            }
            if model.recipe.style.shape == .subject {
                FootnoteLabel(text: "Il soggetto viene ritagliato su ogni fotogramma. Funziona meglio con persone, animali e oggetti ben visibili.")
            }
        }
    }

    private var textPanel: some View {
        VStack(alignment: .leading, spacing: 12) {
            TextField("Scrivi un testo", text: $model.captionText, axis: .vertical)
                .lineLimit(1...2)
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
                .background(Theme.tileBackground, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .submitLabel(.done)
                .onChange(of: model.captionText) { _, newValue in
                    if newValue.count > 60 { model.captionText = String(newValue.prefix(60)) }
                    if newValue.contains("\n") { model.captionText = newValue.replacingOccurrences(of: "\n", with: " ") }
                }

            Picker("Posizione", selection: $model.captionPosition) {
                ForEach(CaptionPosition.allCases, id: \.self) { Text($0.title).tag($0) }
            }
            .pickerStyle(.segmented)

            Picker("Stile", selection: $model.captionStyle) {
                ForEach(CaptionStyle.allCases, id: \.self) { Text($0.title).tag($0) }
            }
            .pickerStyle(.segmented)
        }
    }

    @ViewBuilder
    private var soundPanel: some View {
        if !model.hasAudio {
            VStack(alignment: .leading, spacing: 12) {
                Text("Questo sticker non ha audio.")
                    .foregroundStyle(.secondary)
                Button {
                    isPickingAudio = true
                } label: {
                    Label("Aggiungi un audio", systemImage: "plus")
                }
                .buttonStyle(.bordered)
                FootnoteLabel(text: "Puoi usare un MP3, un M4A, un WAV o l'audio di un video.")
            }
        } else {
            VStack(alignment: .leading, spacing: 12) {
                Toggle("Includi l'audio nello sticker", isOn: $model.recipe.includeSound)

                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        Text("Volume")
                        Spacer()
                        Text(Format.decibels(model.recipe.audio.gainDB))
                            .monospacedDigit()
                            .foregroundStyle(.secondary)
                    }
                    Slider(value: $model.recipe.audio.gainDB, in: -12...12, step: 0.5)
                }
                .disabled(!model.recipe.includeSound)

                Toggle("Volume uniforme", isOn: $model.recipe.audio.normalize)
                    .disabled(!model.recipe.includeSound)

                HStack(spacing: 8) {
                    Button("Cambia audio") { isPickingAudio = true }
                    if model.videoHasOwnAudio, model.videoURL != nil, model.audioURL != model.videoURL {
                        Button("Usa l'audio del video") {
                            Task { await model.useVideoSound() }
                        }
                    }
                }
                .buttonStyle(.bordered)
                .controlSize(.small)

                FootnoteLabel(text: "Con il volume uniforme tutti gli sticker suonano allo stesso livello, come consiglia WhatsApp.")
            }
        }
    }

    private var picturePanel: some View {
        VStack(alignment: .leading, spacing: 12) {
            if model.availableVisuals.count > 1 {
                Picker("Immagine", selection: Binding(get: { model.visualKind }, set: { model.selectVisual($0) })) {
                    ForEach(model.availableVisuals) { Text($0.title).tag($0) }
                }
                .pickerStyle(.segmented)
            }

            HStack(spacing: 8) {
                PhotosPicker(selection: $photoItem, matching: .images) {
                    Label("Foto", systemImage: "photo")
                }
                PhotosPicker(selection: $videoItem, matching: .videos) {
                    Label("Video", systemImage: "video")
                }
            }
            .buttonStyle(.bordered)
            .controlSize(.small)

            switch model.visualKind {
            case .image:
                Picker("Movimento", selection: $model.recipe.motion) {
                    ForEach(ImageMotion.allCases, id: \.self) { Text($0.title).tag($0) }
                }
                .pickerStyle(.segmented)
                FootnoteLabel(text: "Le foto si muovono leggermente: WhatsApp non accetta sticker fermi e animati nello stesso pacchetto.")
            case .waveform:
                Picker("Colori", selection: $model.waveformStyle) {
                    ForEach(WaveformStyle.allCases, id: \.self) { Text($0.title).tag($0) }
                }
                .pickerStyle(.segmented)
                FootnoteLabel(text: "Le barre seguono il volume dell'audio. Puoi scegliere una foto o un video al loro posto.")
            case .video:
                EmptyView()
            }
        }
    }

    // MARK: - Actions

    private func compose() {
        Task {
            do {
                let sticker = try await model.compose()
                onComposed(sticker)
            } catch is CancellationError {
            } catch {
                errorMessage = error.localizedDescription
            }
        }
    }

    private func importPhoto() {
        guard let item = photoItem else { return }
        photoItem = nil
        Task {
            isImportingMedia = true
            defer { isImportingMedia = false }
            do {
                guard let picked = try await item.loadTransferable(type: PickedImage.self) else { return }
                await model.setImage(picked.url)
            } catch {
                errorMessage = "Non riesco ad aprire la foto: \(error.localizedDescription)"
            }
        }
    }

    private func importVideo() {
        guard let item = videoItem else { return }
        videoItem = nil
        Task {
            isImportingMedia = true
            defer { isImportingMedia = false }
            do {
                guard let picked = try await item.loadTransferable(type: PickedMovie.self) else { return }
                await model.setVideo(picked.url)
            } catch {
                errorMessage = "Non riesco ad aprire il video: \(error.localizedDescription)"
            }
        }
    }

    private func importAudio(_ result: Result<URL, Error>) {
        switch result {
        case .success(let url):
            Task {
                isImportingMedia = true
                defer { isImportingMedia = false }
                do {
                    let copy = try MediaStorage.copyIn(url)
                    await model.setAudio(copy)
                } catch {
                    errorMessage = "Non riesco ad aprire il file: \(error.localizedDescription)"
                }
            }
        case .failure(let error):
            errorMessage = error.localizedDescription
        }
    }
}
