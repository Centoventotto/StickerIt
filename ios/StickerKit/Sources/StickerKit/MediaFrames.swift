import AVFoundation
import CoreGraphics
import Foundation
import ImageIO

/// Reads upright frames from a movie file.
public final class VideoFrameExtractor: @unchecked Sendable {
    public let url: URL
    public let duration: Double
    /// Size of the frames once rotated upright.
    public let presentationSize: CGSize
    private let asset: AVURLAsset

    public init(url: URL) async throws {
        self.url = url
        asset = AVURLAsset(url: url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
        let tracks: [AVAssetTrack]
        do {
            tracks = try await asset.loadTracks(withMediaType: .video)
        } catch {
            throw StickerError.unreadableMedia(error.localizedDescription)
        }
        guard let track = tracks.first else { throw StickerError.noVideoTrack }
        let (naturalSize, transform) = try await track.load(.naturalSize, .preferredTransform)
        let rotated = CGRect(origin: .zero, size: naturalSize).applying(transform)
        presentationSize = CGSize(width: abs(rotated.width), height: abs(rotated.height))
        let seconds = try await asset.load(.duration).seconds
        duration = seconds.isFinite ? seconds : 0
    }

    /// One frame per requested time, in the same order. Frames that cannot be decoded are
    /// replaced by the closest decoded one.
    public func images(
        at times: [Double],
        tolerance: Double,
        maxDimension: CGFloat = 1280,
        progress: (@Sendable (Double) -> Void)? = nil
    ) async throws -> [CGImage] {
        guard !times.isEmpty else { return [] }
        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: maxDimension, height: maxDimension)
        let toleranceTime = CMTime(seconds: max(0, tolerance), preferredTimescale: 600)
        generator.requestedTimeToleranceBefore = toleranceTime
        generator.requestedTimeToleranceAfter = toleranceTime

        let keys = times.map { Self.key(for: $0) }
        let uniqueKeys = Array(Set(keys)).sorted()
        let requests = uniqueKeys.map { NSValue(time: CMTime(value: $0, timescale: 600)) }

        let decoded: [Int64: CGImage] = try await withCheckedThrowingContinuation { continuation in
            let collector = FrameCollector(expected: requests.count, progress: progress) { result in
                continuation.resume(with: result)
            }
            generator.generateCGImagesAsynchronously(forTimes: requests) { requested, image, _, result, _ in
                let key = CMTimeConvertScale(requested, timescale: 600, method: .roundHalfAwayFromZero).value
                collector.receive(key: key, image: result == .succeeded ? image : nil)
            }
        }
        // The generator stops calling back if it is released before it finishes.
        withExtendedLifetime(generator) {}

        guard !decoded.isEmpty else { throw StickerError.unreadableMedia("fotogrammi video") }
        let sortedKeys = decoded.keys.sorted()
        return keys.map { key in
            if let image = decoded[key] { return image }
            // Closest decoded frame.
            let nearest = sortedKeys.min(by: { abs($0 - key) < abs($1 - key) }) ?? sortedKeys[0]
            return decoded[nearest]!
        }
    }

    /// One frame, for previews.
    public func image(at time: Double, maxDimension: CGFloat = 1280) async throws -> CGImage {
        let frames = try await images(at: [time], tolerance: 0.02, maxDimension: maxDimension)
        guard let first = frames.first else { throw StickerError.unreadableMedia("fotogramma") }
        return first
    }

    private static func key(for time: Double) -> Int64 {
        Int64((max(0, time) * 600).rounded())
    }
}

private final class FrameCollector: @unchecked Sendable {
    private let lock = NSLock()
    private let expected: Int
    private var received = 0
    private var images: [Int64: CGImage] = [:]
    private let progress: (@Sendable (Double) -> Void)?
    private let completion: (Result<[Int64: CGImage], Error>) -> Void
    private var finished = false

    init(expected: Int, progress: (@Sendable (Double) -> Void)?, completion: @escaping (Result<[Int64: CGImage], Error>) -> Void) {
        self.expected = expected
        self.progress = progress
        self.completion = completion
    }

    func receive(key: Int64, image: CGImage?) {
        lock.lock()
        if let image { images[key] = image }
        received += 1
        let done = received >= expected && !finished
        if done { finished = true }
        let fraction = Double(received) / Double(max(1, expected))
        let result = images
        lock.unlock()
        progress?(fraction)
        if done { completion(.success(result)) }
    }
}

public enum ImageFiles {
    /// Loads a picture upright (EXIF orientation applied), at most `maxPixelSize` on its longer side.
    public static func load(url: URL, maxPixelSize: Int = 2048) throws -> CGImage {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else {
            throw StickerError.invalidImage("file non leggibile")
        }
        return try load(source: source, maxPixelSize: maxPixelSize)
    }

    public static func load(data: Data, maxPixelSize: Int = 2048) throws -> CGImage {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else {
            throw StickerError.invalidImage("dati non leggibili")
        }
        return try load(source: source, maxPixelSize: maxPixelSize)
    }

    private static func load(source: CGImageSource, maxPixelSize: Int) throws -> CGImage {
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixelSize,
            kCGImageSourceShouldCacheImmediately: true,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
            throw StickerError.invalidImage("formato non supportato")
        }
        return image
    }

    public static func pngData(_ image: CGImage) throws -> Data {
        let data = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(data as CFMutableData, "public.png" as CFString, 1, nil) else {
            throw StickerError.imageExportFailed
        }
        CGImageDestinationAddImage(destination, image, nil)
        guard CGImageDestinationFinalize(destination) else { throw StickerError.imageExportFailed }
        return data as Data
    }

    /// The picture redrawn as a `size` x `size` square.
    public static func scaled(_ image: CGImage, to size: Int) -> CGImage? {
        guard let context = CaptionRenderer.makeContext(size: size) else { return nil }
        context.interpolationQuality = .high
        context.draw(image, in: CGRect(x: 0, y: 0, width: size, height: size))
        return context.makeImage()
    }
}
