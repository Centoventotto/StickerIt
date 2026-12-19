import CoreGraphics
import Foundation
import StickerKit

/// Renders single frames for the editor. It keeps the decoded sources and the last video frame,
/// so moving the crop or changing the style only redraws the sticker.
actor PreviewEngine {
    private var extractors: [URL: VideoFrameExtractor] = [:]
    private var pictures: [URL: CGImage] = [:]
    private var lastFrame: (url: URL, time: Double, image: CGImage)?
    private var renderer: StickerRenderer?

    struct VideoInfo: Sendable {
        var duration: Double
        var size: CGSize
    }

    func videoInfo(_ url: URL) async throws -> VideoInfo {
        let extractor = try await extractor(for: url)
        return VideoInfo(duration: extractor.duration, size: extractor.presentationSize)
    }

    func imageSize(_ url: URL) throws -> CGSize {
        let picture = try picture(for: url)
        return CGSize(width: picture.width, height: picture.height)
    }

    /// The finished sticker frame.
    /// - Parameters:
    ///   - sourceTime: time in the video file, for video sources.
    ///   - clipTime: time inside the clip, for movement and the sound wave.
    ///   - level: loudness 0...1 around `clipTime`.
    func render(
        visual: VisualSource,
        style: RenderStyle,
        motion: ImageMotion,
        sourceTime: Double,
        clipTime: Double,
        level: @escaping @Sendable (Double) -> Float
    ) async throws -> CGImage {
        let picture: CGImage
        var movement = MotionState.identity
        switch visual {
        case .video(let url):
            if let lastFrame, lastFrame.url == url, abs(lastFrame.time - sourceTime) < 0.015 {
                picture = lastFrame.image
            } else {
                let extractor = try await extractor(for: url)
                picture = try await extractor.image(at: sourceTime, maxDimension: 1024)
                lastFrame = (url, sourceTime, picture)
            }
        case .image(let url):
            picture = try self.picture(for: url)
            movement = motion.state(at: clipTime, level: level(clipTime))
        case .waveform(let style):
            let levels = WaveformVisual.barLevels(at: clipTime, level: level)
            guard let wave = WaveformVisual.image(levels: levels, style: style, size: StickerLimits.canvasSize) else {
                throw StickerError.imageExportFailed
            }
            picture = wave
        }

        let renderer = try renderer(for: style)
        let base = renderer.baseSticker(from: picture)
        guard let image = renderer.frameImage(base: base, motion: movement) else { throw StickerError.imageExportFailed }
        return image
    }

    private func extractor(for url: URL) async throws -> VideoFrameExtractor {
        if let existing = extractors[url] { return existing }
        let created = try await VideoFrameExtractor(url: url)
        extractors[url] = created
        return created
    }

    private func picture(for url: URL) throws -> CGImage {
        if let existing = pictures[url] { return existing }
        let loaded = try ImageFiles.load(url: url, maxPixelSize: 1600)
        pictures[url] = loaded
        return loaded
    }

    private func renderer(for style: RenderStyle) throws -> StickerRenderer {
        if let renderer, renderer.style == style { return renderer }
        let created = try StickerRenderer(style: style)
        renderer = created
        return created
    }
}
