import CoreGraphics
import Foundation
@testable import StickerKit

enum TestSupport {
    /// Folder where tests leave their outputs (uploaded as a CI artifact when STICKERKIT_OUTPUT is set).
    static let outputDirectory: URL = {
        let base: URL
        if let path = ProcessInfo.processInfo.environment["STICKERKIT_OUTPUT"], !path.isEmpty {
            base = URL(fileURLWithPath: path, isDirectory: true)
        } else {
            base = FileManager.default.temporaryDirectory.appendingPathComponent("StickerKitTests", isDirectory: true)
        }
        try? FileManager.default.createDirectory(at: base, withIntermediateDirectories: true)
        return base
    }()

    static func save(_ data: Data, as name: String) {
        try? data.write(to: outputDirectory.appendingPathComponent(name))
    }

    /// A tone with a little vibrato and a fade, so the encoder sees something music-like.
    static func tone(seconds: Double, frequency: Double = 440, amplitude: Float = 0.4) -> PCMAudio {
        let count = Int(seconds * PCMAudio.sampleRate)
        var samples = [Float](repeating: 0, count: count)
        for index in 0..<count {
            let t = Double(index) / PCMAudio.sampleRate
            let vibrato = 1 + 0.01 * sin(2 * Double.pi * 5 * t)
            samples[index] = amplitude * Float(sin(2 * Double.pi * frequency * vibrato * t))
        }
        return PCMAudio(samples: samples)
    }

    /// Frames of a coloured disc moving across a transparent canvas.
    static func movingFrames(count: Int, durationMs: Int, size: Int = 512) -> [RGBAFrame] {
        (0..<count).map { index in
            var pixels = [UInt8](repeating: 0, count: size * size * 4)
            let progress = Double(index) / Double(max(1, count - 1))
            let centerX = Double(size) * (0.25 + 0.5 * progress)
            let centerY = Double(size) * 0.5
            let radius = Double(size) * 0.2
            for y in 0..<size {
                for x in 0..<size {
                    let dx = Double(x) - centerX
                    let dy = Double(y) - centerY
                    if dx * dx + dy * dy <= radius * radius {
                        let offset = (y * size + x) * 4
                        pixels[offset] = UInt8(200 + 55 * progress)
                        pixels[offset + 1] = UInt8(80 + 100 * (Double(y) / Double(size)))
                        pixels[offset + 2] = UInt8(60)
                        pixels[offset + 3] = 255
                    }
                }
            }
            return RGBAFrame(pixels: pixels, width: size, height: size, durationMs: durationMs)
        }
    }

    /// A 640 x 360 test picture with a gradient and a marker in the top-left corner.
    static func testPicture() -> CGImage {
        let width = 640, height = 360
        let context = CGContext(
            data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
            space: CGColorSpace(name: CGColorSpace.sRGB)!,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        )!
        for column in 0..<width {
            let value = CGFloat(column) / CGFloat(width)
            context.setFillColor(CGColor(srgbRed: value, green: 0.4, blue: 1 - value, alpha: 1))
            context.fill(CGRect(x: column, y: 0, width: 1, height: height))
        }
        context.setFillColor(CGColor(srgbRed: 1, green: 1, blue: 0, alpha: 1))
        context.fill(CGRect(x: 10, y: height - 70, width: 60, height: 60))
        return context.makeImage()!
    }
}
