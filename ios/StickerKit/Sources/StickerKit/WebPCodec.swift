import CoreGraphics
import Foundation
import libwebp

public struct WebPInfo: Sendable, Equatable {
    public var width: Int
    public var height: Int
    public var frameCount: Int
    public var frameDurationsMs: [Int]

    public var isAnimated: Bool { frameCount > 1 }
    public var totalDurationMs: Int { frameDurationsMs.reduce(0, +) }
    public var minFrameDurationMs: Int { frameDurationsMs.min() ?? 0 }
}

public struct DecodedFrame: @unchecked Sendable {
    public var image: CGImage
    public var durationMs: Int
}

public enum WebPCodec {
    // MARK: - Encoding

    /// Encodes an animation with lossy frames at `quality` (0...100).
    public static func encodeAnimation(_ frames: [RGBAFrame], quality: Float, method: Int32 = 4) throws -> Data {
        guard let first = frames.first else { throw StickerError.webpFailure("nessun fotogramma") }

        var options = WebPAnimEncoderOptions()
        guard WebPAnimEncoderOptionsInit(&options) != 0 else { throw StickerError.webpFailure("versione libwebp") }
        options.anim_params.loop_count = 0
        options.anim_params.bgcolor = 0x0000_0000 // transparent
        options.minimize_size = 0
        options.allow_mixed = 0

        guard let encoder = WebPAnimEncoderNew(Int32(first.width), Int32(first.height), &options) else {
            throw StickerError.webpFailure("encoder")
        }
        defer { WebPAnimEncoderDelete(encoder) }

        var config = WebPConfig()
        guard WebPConfigInit(&config) != 0 else { throw StickerError.webpFailure("configurazione") }
        config.lossless = 0
        config.quality = max(0, min(100, quality))
        config.method = method
        config.exact = 0
        guard WebPValidateConfig(&config) != 0 else { throw StickerError.webpFailure("configurazione") }

        var timestamp: Int32 = 0
        for frame in frames {
            var picture = WebPPicture()
            guard WebPPictureInit(&picture) != 0 else { throw StickerError.webpFailure("fotogramma") }
            picture.width = Int32(frame.width)
            picture.height = Int32(frame.height)
            picture.use_argb = 1
            let imported = frame.pixels.withUnsafeBufferPointer { pixels -> Int32 in
                WebPPictureImportRGBA(&picture, pixels.baseAddress, Int32(frame.width * 4))
            }
            guard imported != 0 else {
                WebPPictureFree(&picture)
                throw StickerError.webpFailure("memoria")
            }
            let added = WebPAnimEncoderAdd(encoder, &picture, timestamp, &config)
            WebPPictureFree(&picture)
            guard added != 0 else { throw StickerError.webpFailure(lastError(encoder)) }
            timestamp += Int32(frame.durationMs)
        }
        // A last call without a picture sets the duration of the final frame.
        guard WebPAnimEncoderAdd(encoder, nil, timestamp, nil) != 0 else {
            throw StickerError.webpFailure(lastError(encoder))
        }

        var output = WebPData()
        WebPDataInit(&output)
        guard WebPAnimEncoderAssemble(encoder, &output) != 0, let bytes = output.bytes else {
            throw StickerError.webpFailure(lastError(encoder))
        }
        let data = Data(bytes: bytes, count: output.size)
        WebPDataClear(&output)
        return data
    }

    private static func lastError(_ encoder: OpaquePointer) -> String {
        guard let message = WebPAnimEncoderGetError(encoder) else { return "errore sconosciuto" }
        let text = String(cString: message)
        return text.isEmpty ? "errore sconosciuto" : text
    }

    public struct FittedAnimation {
        public var data: Data
        public var quality: Float
        public var frameCount: Int
    }

    /// Encodes the animation as well as possible while staying under `maxBytes`: first lowers the
    /// quality, then the frame rate.
    public static func encodeAnimationFitting(
        _ frames: [RGBAFrame],
        maxBytes: Int,
        initialQuality: Float,
        attempt: ((Int) -> Void)? = nil
    ) throws -> FittedAnimation {
        var current = frames
        var quality = initialQuality
        var lastSize = 0
        for index in 0..<9 {
            attempt?(index)
            let data = try encodeAnimation(current, quality: quality)
            lastSize = data.count
            if data.count <= maxBytes {
                return FittedAnimation(data: data, quality: quality, frameCount: current.count)
            }
            let overshoot = Double(data.count) / Double(maxBytes)
            if quality > 42 {
                let step: Float = overshoot > 2 ? 28 : (overshoot > 1.4 ? 18 : 10)
                quality = max(42, quality - step)
            } else if current.count > 4 {
                current = decimate(current, keeping: max(0.5, min(0.8, 1 / overshoot)))
                quality = 55
            } else if quality > 20 {
                quality = max(20, quality - 12)
            } else {
                break
            }
        }
        throw StickerError.stickerTooLarge(lastSize)
    }

    /// Fewer frames with the same total duration.
    static func decimate(_ frames: [RGBAFrame], keeping ratio: Double) -> [RGBAFrame] {
        let count = frames.count
        let target = max(2, Int((Double(count) * ratio).rounded()))
        guard target < count else { return frames }
        var result: [RGBAFrame] = []
        result.reserveCapacity(target)
        for index in 0..<target {
            let start = index * count / target
            let end = (index + 1) * count / target
            var frame = frames[start]
            frame.durationMs = frames[start..<end].reduce(0) { $0 + $1.durationMs }
            result.append(frame)
        }
        return result
    }

    // MARK: - Inspection

    public static func info(of data: Data) throws -> WebPInfo {
        try data.withUnsafeBytes { raw -> WebPInfo in
            guard let base = raw.bindMemory(to: UInt8.self).baseAddress else {
                throw StickerError.invalidImage("file vuoto")
            }
            var webpData = WebPData(bytes: base, size: raw.count)
            guard let demux = WebPDemux(&webpData) else { throw StickerError.invalidImage("WebP non valido") }
            defer { WebPDemuxDelete(demux) }

            let width = Int(WebPDemuxGetI(demux, WEBP_FF_CANVAS_WIDTH))
            let height = Int(WebPDemuxGetI(demux, WEBP_FF_CANVAS_HEIGHT))
            let frameCount = Int(WebPDemuxGetI(demux, WEBP_FF_FRAME_COUNT))
            var durations: [Int] = []
            var iterator = WebPIterator()
            if WebPDemuxGetFrame(demux, 1, &iterator) != 0 {
                repeat {
                    durations.append(Int(iterator.duration))
                } while WebPDemuxNextFrame(&iterator) != 0
                WebPDemuxReleaseIterator(&iterator)
            }
            return WebPInfo(width: width, height: height, frameCount: frameCount, frameDurationsMs: durations)
        }
    }

    // MARK: - Decoding

    /// All frames, fully composited, with their durations.
    public static func decodeFrames(_ data: Data) throws -> [DecodedFrame] {
        try data.withUnsafeBytes { raw -> [DecodedFrame] in
            guard let base = raw.bindMemory(to: UInt8.self).baseAddress else {
                throw StickerError.invalidImage("file vuoto")
            }
            var webpData = WebPData(bytes: base, size: raw.count)
            var options = WebPAnimDecoderOptions()
            guard WebPAnimDecoderOptionsInit(&options) != 0 else { throw StickerError.invalidImage("versione libwebp") }
            options.color_mode = MODE_RGBA
            options.use_threads = 0
            guard let decoder = WebPAnimDecoderNew(&webpData, &options) else {
                throw StickerError.invalidImage("WebP non valido")
            }
            defer { WebPAnimDecoderDelete(decoder) }

            var info = WebPAnimInfo()
            guard WebPAnimDecoderGetInfo(decoder, &info) != 0 else { throw StickerError.invalidImage("WebP non valido") }
            let width = Int(info.canvas_width)
            let height = Int(info.canvas_height)
            let byteCount = width * height * 4

            var frames: [DecodedFrame] = []
            var previousTimestamp = 0
            while WebPAnimDecoderHasMoreFrames(decoder) != 0 {
                var buffer: UnsafeMutablePointer<UInt8>?
                var timestamp: Int32 = 0
                guard WebPAnimDecoderGetNext(decoder, &buffer, &timestamp) != 0, let buffer else { break }
                let pixels = Data(bytes: buffer, count: byteCount)
                guard let image = makeImage(rgba: pixels, width: width, height: height) else { continue }
                let end = Int(timestamp)
                frames.append(DecodedFrame(image: image, durationMs: max(0, end - previousTimestamp)))
                previousTimestamp = end
            }
            guard !frames.isEmpty else { throw StickerError.invalidImage("nessun fotogramma") }
            // A still WebP reports no duration.
            if frames.count == 1 && frames[0].durationMs == 0 { frames[0].durationMs = 1000 }
            return frames
        }
    }

    /// First frame only, for thumbnails.
    public static func firstFrame(_ data: Data) throws -> CGImage {
        guard let frame = try decodeFrames(data).first else { throw StickerError.invalidImage("nessun fotogramma") }
        return frame.image
    }

    static func makeImage(rgba: Data, width: Int, height: Int) -> CGImage? {
        guard let provider = CGDataProvider(data: rgba as CFData) else { return nil }
        return CGImage(
            width: width,
            height: height,
            bitsPerComponent: 8,
            bitsPerPixel: 32,
            bytesPerRow: width * 4,
            space: CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.last.rawValue),
            provider: provider,
            decode: nil,
            shouldInterpolate: true,
            intent: .defaultIntent
        )
    }
}
