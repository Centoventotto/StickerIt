import CoreGraphics
import Foundation

/// Where the picture of a sticker comes from.
public enum VisualSource: Sendable, Equatable {
    /// Frames of a movie file.
    case video(URL)
    /// A still picture, animated with an `ImageMotion`.
    case image(URL)
    /// A sound wave drawn from the audio.
    case waveform(WaveformStyle)
}

public struct StickerSources: Sendable, Equatable {
    /// File whose sound is used; nil for a silent sticker.
    public var audio: URL?
    public var visual: VisualSource

    public init(audio: URL?, visual: VisualSource) {
        self.audio = audio
        self.visual = visual
    }

    /// The picture is the same movie as the sound, so frames follow the selected stretch.
    public var visualFollowsAudio: Bool {
        if case .video(let url) = visual, let audio { return url == audio }
        return false
    }
}

/// Everything the user chose in the editor.
public struct StickerRecipe: Codable, Hashable, Sendable {
    /// Start of the selected stretch, in seconds of the sound file (or of the video when silent).
    public var start: Double
    public var duration: Double
    /// Start of the picture when the video is a different file from the sound.
    public var visualStart: Double
    public var style: StyleOptions
    public var motion: ImageMotion
    public var audio: AudioProcessingOptions
    public var includeSound: Bool
    /// Frames per second; nil picks one from the duration.
    public var framesPerSecond: Int?

    public struct StyleOptions: Codable, Hashable, Sendable {
        public var crop: CropSpec
        public var shape: StickerShape
        public var outline: Bool
        public var caption: Caption?

        public init(crop: CropSpec = CropSpec(), shape: StickerShape = .rounded, outline: Bool = true, caption: Caption? = nil) {
            self.crop = crop
            self.shape = shape
            self.outline = outline
            self.caption = caption
        }
    }

    public init(
        start: Double = 0,
        duration: Double = 3,
        visualStart: Double = 0,
        style: StyleOptions = StyleOptions(),
        motion: ImageMotion = .breathe,
        audio: AudioProcessingOptions = AudioProcessingOptions(),
        includeSound: Bool = true,
        framesPerSecond: Int? = nil
    ) {
        self.start = start
        self.duration = duration
        self.visualStart = visualStart
        self.style = style
        self.motion = motion
        self.audio = audio
        self.includeSound = includeSound
        self.framesPerSecond = framesPerSecond
    }

    public var renderStyle: RenderStyle {
        RenderStyle(crop: style.crop, shape: style.shape, outline: style.outline, caption: style.caption)
    }

    public var clampedDuration: Double {
        min(StickerLimits.maxClipDuration, max(StickerLimits.minClipDuration, duration))
    }

    public static func automaticFramesPerSecond(for duration: Double) -> Int {
        switch duration {
        case ..<3.5: return 15
        case ..<6.5: return 12
        default: return 10
        }
    }
}

public struct ComposedSticker: Sendable {
    public var webp: Data
    public var sound: Data?
    public var thumbnailPNG: Data
    public var durationMs: Int
    public var frameCount: Int
    public var quality: Float

    public init(webp: Data, sound: Data?, thumbnailPNG: Data, durationMs: Int, frameCount: Int, quality: Float) {
        self.webp = webp
        self.sound = sound
        self.thumbnailPNG = thumbnailPNG
        self.durationMs = durationMs
        self.frameCount = frameCount
        self.quality = quality
    }
}

public struct ComposeProgress: Sendable {
    public enum Stage: Sendable {
        case sound
        case frames
        case compression
    }

    public var stage: Stage
    /// Overall progress, 0...1.
    public var fraction: Double
}

public enum StickerComposer {
    /// Builds the WebP animation and the Opus sound of a sticker.
    public static func compose(
        sources: StickerSources,
        recipe: StickerRecipe,
        progress: @escaping @Sendable (ComposeProgress) -> Void = { _ in }
    ) async throws -> ComposedSticker {
        let duration = recipe.clampedDuration
        progress(ComposeProgress(stage: .sound, fraction: 0))

        // 1. Sound
        var processed: PCMAudio?
        if recipe.includeSound, let audioURL = sources.audio {
            let pcm = try await AudioLoader.load(url: audioURL, start: recipe.start, duration: duration)
            if pcm.samples.count > Int(PCMAudio.sampleRate * 0.05) {
                processed = AudioProcessor.process(pcm, options: recipe.audio)
            }
        }
        var sound: Data?
        if let processed {
            let encoded = try OpusSound.encode(processed)
            if encoded.count > StickerLimits.maxSoundBytes { throw StickerError.soundTooLarge(encoded.count) }
            sound = encoded
        }
        try Task.checkCancellation()
        progress(ComposeProgress(stage: .frames, fraction: 0.08))

        // 2. Timing
        let fps = recipe.framesPerSecond ?? StickerRecipe.automaticFramesPerSecond(for: duration)
        let totalMs = Int((duration * 1000).rounded())
        let frameCount = max(2, Int((duration * Double(fps)).rounded()))
        let starts = (0...frameCount).map { Int((Double($0) * Double(totalMs) / Double(frameCount)).rounded()) }
        let durations = (0..<frameCount).map { starts[$0 + 1] - starts[$0] }
        let times = (0..<frameCount).map { Double(starts[$0]) / 1000 }

        // Loudness over time, for pictures that move with the sound.
        let envelopeStep = 0.01
        let envelope: [Float]
        if let processed {
            let gridTimes = stride(from: 0.0, through: duration + 0.5, by: envelopeStep).map { $0 }
            envelope = AudioProcessor.envelope(processed, at: gridTimes)
        } else {
            envelope = []
        }
        let level: (Double) -> Float = { time in
            guard !envelope.isEmpty else { return 0.35 }
            let index = min(envelope.count - 1, max(0, Int((time / envelopeStep).rounded())))
            return envelope[index]
        }

        // 3. Frames
        let renderer = try StickerRenderer(style: recipe.renderStyle)
        var frames: [RGBAFrame] = []
        frames.reserveCapacity(frameCount)
        let frameProgress: @Sendable (Double) -> Void = { fraction in
            progress(ComposeProgress(stage: .frames, fraction: 0.08 + 0.42 * fraction))
        }

        switch sources.visual {
        case .video(let url):
            let extractor = try await VideoFrameExtractor(url: url)
            let origin = sources.visualFollowsAudio ? recipe.start : recipe.visualStart
            let videoTimes = times.map { wrappedTime(origin + $0, origin: origin, length: extractor.duration) }
            let images = try await extractor.images(
                at: videoTimes,
                tolerance: 0.5 / Double(fps),
                maxDimension: 1024,
                progress: { frameProgress($0 * 0.5) }
            )
            for index in 0..<frameCount {
                try Task.checkCancellation()
                let base = renderer.baseSticker(from: images[index])
                frames.append(renderer.frame(base: base, durationMs: durations[index]))
                frameProgress(0.5 + 0.5 * Double(index + 1) / Double(frameCount))
            }

        case .image(let url):
            let picture = try ImageFiles.load(url: url)
            let base = renderer.baseSticker(from: picture)
            for index in 0..<frameCount {
                try Task.checkCancellation()
                let state = recipe.motion.state(at: times[index], level: smoothedLevel(level, at: times[index]))
                frames.append(renderer.frame(base: base, motion: state, durationMs: durations[index]))
                frameProgress(Double(index + 1) / Double(frameCount))
            }

        case .waveform(let style):
            for index in 0..<frameCount {
                try Task.checkCancellation()
                let levels = WaveformVisual.barLevels(at: times[index], level: level)
                guard let wave = WaveformVisual.image(levels: levels, style: style, size: renderer.size) else {
                    throw StickerError.imageExportFailed
                }
                let base = renderer.baseSticker(from: wave)
                frames.append(renderer.frame(base: base, durationMs: durations[index]))
                frameProgress(Double(index + 1) / Double(frameCount))
            }
        }

        // 4. Compression
        let initialQuality: Float = frameCount > 90 ? 64 : (frameCount > 50 ? 70 : 78)
        let fitted = try WebPCodec.encodeAnimationFitting(
            frames,
            maxBytes: StickerLimits.targetAnimatedStickerBytes,
            initialQuality: initialQuality,
            attempt: { attempt in
                progress(ComposeProgress(stage: .compression, fraction: min(0.97, 0.55 + 0.1 * Double(attempt))))
            }
        )
        _ = try StickerValidator.validateAnimatedSticker(fitted.data)

        let thumbnail: Data
        if let firstFrame = WebPCodec.makeImage(rgba: Data(frames[0].pixels), width: frames[0].width, height: frames[0].height),
           let small = ImageFiles.scaled(firstFrame, to: 256) {
            thumbnail = try ImageFiles.pngData(small)
        } else {
            throw StickerError.imageExportFailed
        }
        progress(ComposeProgress(stage: .compression, fraction: 1))

        return ComposedSticker(
            webp: fitted.data,
            sound: sound,
            thumbnailPNG: thumbnail,
            durationMs: totalMs,
            frameCount: fitted.frameCount,
            quality: fitted.quality
        )
    }

    /// One finished frame (shape, border, caption, movement) at `time` seconds into the clip,
    /// for the editor preview.
    public static func previewFrame(sources: StickerSources, recipe: StickerRecipe, at time: Double) async throws -> CGImage {
        let renderer = try StickerRenderer(style: recipe.renderStyle)
        let picture: CGImage
        var motion = MotionState.identity
        switch sources.visual {
        case .video(let url):
            let extractor = try await VideoFrameExtractor(url: url)
            let origin = sources.visualFollowsAudio ? recipe.start : recipe.visualStart
            picture = try await extractor.image(at: wrappedTime(origin + time, origin: origin, length: extractor.duration), maxDimension: 1024)
        case .image(let url):
            picture = try ImageFiles.load(url: url)
            motion = recipe.motion.state(at: time, level: 0.6)
        case .waveform(let style):
            let levels = WaveformVisual.barLevels(at: time) { _ in 0.6 }
            guard let wave = WaveformVisual.image(levels: levels, style: style, size: renderer.size) else {
                throw StickerError.imageExportFailed
            }
            picture = wave
        }
        let base = renderer.baseSticker(from: picture)
        guard let image = renderer.frameImage(base: base, motion: motion) else { throw StickerError.imageExportFailed }
        return image
    }

    /// Plays a short video again from `origin` when the sticker is longer than what is left of it.
    public static func wrappedTime(_ time: Double, origin: Double, length: Double) -> Double {
        guard length > 0 else { return max(0, time) }
        let usable = length - origin
        if usable <= 0.1 { return max(0, length - 0.05) }
        if time < length - 0.02 { return max(0, time) }
        return origin + (time - origin).truncatingRemainder(dividingBy: usable)
    }

    private static func smoothedLevel(_ level: (Double) -> Float, at time: Double) -> Float {
        // Average a short window so the picture follows the beat without jitter.
        let offsets: [Double] = [-0.06, -0.03, 0, 0.03, 0.06]
        let sum = offsets.reduce(Float(0)) { $0 + level(max(0, time + $1)) }
        return sum / Float(offsets.count)
    }
}
