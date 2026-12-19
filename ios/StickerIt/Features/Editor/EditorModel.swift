import CoreGraphics
import Foundation
import Observation
import StickerKit

enum VisualKind: String, CaseIterable, Identifiable {
    case video
    case image
    case waveform

    var id: String { rawValue }

    var title: String {
        switch self {
        case .video: return "Video"
        case .image: return "Foto"
        case .waveform: return "Onda"
        }
    }
}

enum EditorTool: String, CaseIterable, Identifiable {
    case trim
    case shape
    case text
    case sound
    case picture

    var id: String { rawValue }

    var title: String {
        switch self {
        case .trim: return "Durata"
        case .shape: return "Forma"
        case .text: return "Testo"
        case .sound: return "Audio"
        case .picture: return "Immagine"
        }
    }

    var symbol: String {
        switch self {
        case .trim: return "timer"
        case .shape: return "crop"
        case .text: return "textformat"
        case .sound: return "speaker.wave.2"
        case .picture: return "photo"
        }
    }
}

@MainActor
@Observable
final class EditorModel {
    // MARK: Sources

    private(set) var audioURL: URL?
    private(set) var videoURL: URL?
    private(set) var imageURL: URL?
    let title: String?

    private(set) var visualKind: VisualKind = .waveform
    var waveformStyle: WaveformStyle = .coral
    var recipe = StickerRecipe()
    var captionText: String = ""
    var captionPosition: CaptionPosition = .bottom
    var captionStyle: CaptionStyle = .white

    var tool: EditorTool = .trim

    // MARK: Analysis

    private(set) var isLoading = true
    private(set) var loadError: String?
    private(set) var audioDuration: Double = 0
    private(set) var videoDuration: Double = 0
    private(set) var waveform: Waveform = .empty
    private(set) var sourceSize: CGSize?
    private var videoSize: CGSize?
    private var imageSize: CGSize?
    private(set) var videoHasOwnAudio = false

    // MARK: Preview and playback

    private(set) var previewImage: CGImage?
    private(set) var isRenderingPreview = false
    private var previewQueued = false
    private let engine = PreviewEngine()
    let player = SoundPlayer()
    private(set) var playhead: Double?
    private var playbackTask: Task<Void, Never>?
    private var cropAtGestureStart: CropSpec?
    private(set) var isScrubbing = false

    // MARK: Composition

    private(set) var isComposing = false
    private(set) var composeFraction: Double = 0
    private(set) var composeStage: String = ""
    private var composeTask: Task<ComposedSticker, Error>?

    init(media: ImportedMedia, defaults: UserDefaults = .standard) {
        audioURL = media.audioURL
        videoURL = media.videoURL
        imageURL = media.imageURL
        title = media.title
        recipe.style.shape = defaults.defaultShape
        recipe.style.outline = defaults.defaultOutline
        recipe.audio.normalize = defaults.normalizeAudio
        if videoURL != nil {
            visualKind = .video
        } else if imageURL != nil {
            visualKind = .image
        } else {
            visualKind = .waveform
        }
    }

    // MARK: - Derived values

    var hasAudio: Bool { audioURL != nil }

    /// The clip is chosen on a timeline (sound, or a silent video).
    var hasTimeline: Bool {
        hasAudio || (visualKind == .video && videoURL != nil)
    }

    var timelineDuration: Double {
        hasAudio ? audioDuration : videoDuration
    }

    var maxClipDuration: Double {
        guard hasTimeline, timelineDuration > 0 else { return StickerLimits.maxClipDuration }
        return max(StickerLimits.minClipDuration, min(StickerLimits.maxClipDuration, timelineDuration))
    }

    var availableVisuals: [VisualKind] {
        var kinds: [VisualKind] = []
        if videoURL != nil { kinds.append(.video) }
        if imageURL != nil { kinds.append(.image) }
        if hasAudio { kinds.append(.waveform) }
        return kinds
    }

    var allowsCropping: Bool {
        visualKind != .waveform
    }

    /// The picture is a separate video from the sound, so it has its own start.
    var videoHasOwnTimeline: Bool {
        visualKind == .video && videoURL != nil && hasAudio && videoURL != audioURL
    }

    /// Everything that changes the preview; the view redraws when it changes.
    struct PreviewKey: Hashable {
        var recipe: StickerRecipe
        var visual: VisualKind
        var waveformStyle: WaveformStyle
        var captionText: String
        var captionPosition: CaptionPosition
        var captionStyle: CaptionStyle
    }

    var previewKey: PreviewKey {
        PreviewKey(
            recipe: recipe,
            visual: visualKind,
            waveformStyle: waveformStyle,
            captionText: captionText,
            captionPosition: captionPosition,
            captionStyle: captionStyle
        )
    }

    var visualSource: VisualSource? {
        switch visualKind {
        case .video: return videoURL.map(VisualSource.video)
        case .image: return imageURL.map(VisualSource.image)
        case .waveform: return .waveform(waveformStyle)
        }
    }

    var sources: StickerSources? {
        guard let visualSource else { return nil }
        return StickerSources(audio: audioURL, visual: visualSource)
    }

    /// The recipe as it will be composed.
    var finalRecipe: StickerRecipe {
        var final = recipe
        final.duration = min(maxClipDuration, max(StickerLimits.minClipDuration, recipe.duration))
        if !hasTimeline { final.start = 0 }
        if visualKind == .video && !hasAudio { final.visualStart = final.start }
        let text = captionText.trimmingCharacters(in: .whitespacesAndNewlines)
        final.style.caption = text.isEmpty ? nil : Caption(text: text, position: captionPosition, style: captionStyle)
        if !hasAudio { final.includeSound = false }
        return final
    }

    var canCompose: Bool {
        !isLoading && loadError == nil && sources != nil
    }

    // MARK: - Loading

    private var hasStartedLoading = false

    func load() async {
        guard !hasStartedLoading else { return }
        hasStartedLoading = true
        isLoading = true
        defer { isLoading = false }
        do {
            if let videoURL {
                let info = try await engine.videoInfo(videoURL)
                videoDuration = info.duration
                videoSize = info.size
                videoHasOwnAudio = await AudioLoader.hasAudio(url: videoURL)
                if audioURL == videoURL && !videoHasOwnAudio {
                    audioURL = nil
                }
            }
            if let imageURL {
                imageSize = try await engine.imageSize(imageURL)
            }
            try await analyseAudio()
            updateSourceSize()

            let initialDuration = min(maxClipDuration, hasAudio && videoURL == nil ? 5 : 6)
            recipe.duration = max(StickerLimits.minClipDuration, initialDuration)
            if hasAudio && videoURL == nil {
                recipe.start = waveform.loudestStart(length: recipe.duration)
            }
            loadError = nil
        } catch {
            loadError = error.localizedDescription
        }
        requestPreview()
    }

    private func analyseAudio() async throws {
        guard let audioURL else {
            audioDuration = 0
            waveform = .empty
            return
        }
        audioDuration = try await AudioLoader.duration(url: audioURL)
        waveform = (try? await AudioLoader.waveform(url: audioURL)) ?? .empty
        if audioDuration < 0.2 {
            throw StickerError.emptyAudio
        }
    }

    private func updateSourceSize() {
        switch visualKind {
        case .video: sourceSize = videoSize
        case .image: sourceSize = imageSize
        case .waveform: sourceSize = nil
        }
    }

    // MARK: - Changing sources

    func setImage(_ url: URL) async {
        stopPlayback()
        do {
            imageSize = try await engine.imageSize(url)
            imageURL = url
            selectVisual(.image, force: true)
        } catch {
            loadError = error.localizedDescription
        }
    }

    /// A video used as the picture. When there is no sound yet, its own sound is used.
    func setVideo(_ url: URL) async {
        stopPlayback()
        isLoading = true
        defer { isLoading = false }
        do {
            let info = try await engine.videoInfo(url)
            videoDuration = info.duration
            videoSize = info.size
            videoURL = url
            recipe.visualStart = 0
            if audioURL == nil, await AudioLoader.hasAudio(url: url) {
                audioURL = url
                videoHasOwnAudio = true
                try await analyseAudio()
                recipe.start = 0
            }
            recipe.duration = min(maxClipDuration, recipe.duration)
            selectVisual(.video, force: true)
        } catch {
            loadError = error.localizedDescription
        }
    }

    /// Replaces the sound with another file (an MP3, for example).
    func setAudio(_ url: URL) async {
        stopPlayback()
        isLoading = true
        defer { isLoading = false }
        let previous = audioURL
        let previousStart = recipe.start
        audioURL = url
        do {
            try await analyseAudio()
            // A video that was following its own sound keeps the same stretch of picture.
            if visualKind == .video, previous == videoURL {
                recipe.visualStart = previousStart
            }
            recipe.duration = min(maxClipDuration, max(StickerLimits.minClipDuration, recipe.duration))
            recipe.start = waveform.loudestStart(length: recipe.duration)
            recipe.includeSound = true
            loadError = nil
        } catch {
            audioURL = previous
            try? await analyseAudio()
            loadError = nil
            lastActionError = error.localizedDescription
        }
        requestPreview()
    }

    /// Uses the video's own sound again after it was replaced.
    func useVideoSound() async {
        guard let videoURL, videoHasOwnAudio else { return }
        await setAudio(videoURL)
        recipe.start = recipe.visualStart
    }

    var lastActionError: String?

    // MARK: - Editing

    func selectVisual(_ kind: VisualKind, force: Bool = false) {
        guard force || kind != visualKind else { return }
        stopPlayback()
        visualKind = kind
        recipe.style.crop = CropSpec()
        updateSourceSize()
        requestPreview()
    }

    func setDuration(_ value: Double) {
        let duration = min(maxClipDuration, max(StickerLimits.minClipDuration, (value * 10).rounded() / 10))
        recipe.duration = duration
        if hasTimeline {
            recipe.start = min(recipe.start, max(0, timelineDuration - duration))
        }
    }

    func nudgeStart(by delta: Double) {
        guard hasTimeline else { return }
        recipe.start = min(max(0, timelineDuration - recipe.duration), max(0, recipe.start + delta))
    }

    func timelineEditing(_ editing: Bool) {
        isScrubbing = editing
        if editing { stopPlayback() }
    }

    func cropGestureChanged(translation: CGSize, canvasSide: CGFloat) {
        guard let sourceSize, sourceSize.width > 0, sourceSize.height > 0, canvasSide > 0 else { return }
        if cropAtGestureStart == nil { cropAtGestureStart = recipe.style.crop }
        guard let origin = cropAtGestureStart else { return }
        let shorter = Double(min(sourceSize.width, sourceSize.height))
        let factor = shorter / (Double(canvasSide) * origin.zoom)
        var crop = origin
        crop.centerX = origin.centerX - Double(translation.width) * factor / Double(sourceSize.width)
        crop.centerY = origin.centerY - Double(translation.height) * factor / Double(sourceSize.height)
        recipe.style.crop = crop.clamped(sourceSize: sourceSize)
    }

    func zoomGestureChanged(magnification: CGFloat) {
        guard let sourceSize else { return }
        if cropAtGestureStart == nil { cropAtGestureStart = recipe.style.crop }
        guard let origin = cropAtGestureStart else { return }
        var crop = origin
        crop.zoom = min(CropSpec.maxZoom, max(1, origin.zoom * Double(magnification)))
        recipe.style.crop = crop.clamped(sourceSize: sourceSize)
    }

    func cropGestureEnded() {
        cropAtGestureStart = nil
    }

    func resetCrop() {
        recipe.style.crop = CropSpec()
    }

    // MARK: - Preview

    func requestPreview() {
        previewQueued = true
        guard !isRenderingPreview else { return }
        isRenderingPreview = true
        Task { await renderQueuedPreviews() }
    }

    private func renderQueuedPreviews() async {
        while previewQueued {
            previewQueued = false
            guard let visual = visualSource else { break }
            let recipe = finalRecipe
            let clipTime = playhead ?? 0
            let sourceTime: Double
            if visualKind == .video {
                let origin = (hasAudio && videoURL == audioURL) ? recipe.start : (hasAudio ? recipe.visualStart : recipe.start)
                sourceTime = StickerComposer.wrappedTime(origin + clipTime, origin: origin, length: videoDuration)
            } else {
                sourceTime = 0
            }
            let wave = waveform
            let start = recipe.start
            let silent = !hasAudio
            let level: @Sendable (Double) -> Float = { time in
                silent ? 0.6 : wave.peak(from: start + time - 0.03, to: start + time + 0.03)
            }
            do {
                let image = try await engine.render(
                    visual: visual,
                    style: recipe.renderStyle,
                    motion: recipe.motion,
                    sourceTime: sourceTime,
                    clipTime: clipTime,
                    level: level
                )
                previewImage = image
            } catch {
                if previewImage == nil { loadError = error.localizedDescription }
            }
        }
        isRenderingPreview = false
    }

    // MARK: - Playback

    var isPlaying: Bool { playbackTask != nil }

    func togglePlayback() {
        if isPlaying {
            stopPlayback()
        } else {
            startPlayback()
        }
    }

    func startPlayback() {
        stopPlayback()
        let recipe = finalRecipe
        let audioURL = recipe.includeSound ? self.audioURL : nil
        playbackTask = Task { [weak self] in
            guard let self else { return }
            var audioStarted = false
            if let audioURL {
                if let pcm = try? await AudioLoader.load(url: audioURL, start: recipe.start, duration: recipe.duration) {
                    let options = recipe.audio
                    let processed = await Task.detached(priority: .userInitiated) {
                        AudioProcessor.process(pcm, options: options)
                    }.value
                    guard !Task.isCancelled else { return }
                    self.player.play(processed)
                    audioStarted = true
                }
            }
            let began = Date()
            while !Task.isCancelled {
                let elapsed = audioStarted ? self.player.currentTime : Date().timeIntervalSince(began)
                if elapsed >= recipe.duration || (audioStarted && !self.player.isPlaying) { break }
                self.playhead = elapsed
                self.requestPreview()
                try? await Task.sleep(nanoseconds: 70_000_000)
            }
            if !Task.isCancelled {
                self.finishPlayback()
            }
        }
    }

    func stopPlayback() {
        playbackTask?.cancel()
        finishPlayback()
    }

    private func finishPlayback() {
        playbackTask = nil
        player.stop()
        if playhead != nil {
            playhead = nil
            requestPreview()
        }
    }

    // MARK: - Composition

    func compose() async throws -> ComposedSticker {
        stopPlayback()
        guard let sources else { throw StickerError.imageExportFailed }
        let recipe = finalRecipe
        isComposing = true
        composeFraction = 0
        composeStage = "Preparazione"
        defer {
            isComposing = false
            composeTask = nil
        }
        let (updates, continuation) = AsyncStream<ComposeProgress>.makeStream(bufferingPolicy: .bufferingNewest(1))
        let task = Task.detached(priority: .userInitiated) { () -> ComposedSticker in
            defer { continuation.finish() }
            return try await StickerComposer.compose(sources: sources, recipe: recipe) { progress in
                continuation.yield(progress)
            }
        }
        composeTask = task
        for await progress in updates {
            composeFraction = max(composeFraction, progress.fraction)
            switch progress.stage {
            case .sound: composeStage = "Audio"
            case .frames: composeStage = "Fotogrammi"
            case .compression: composeStage = "Compressione"
            }
        }
        return try await task.value
    }

    func cancelComposition() {
        composeTask?.cancel()
    }
}
