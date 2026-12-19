import CoreGraphics
import Foundation

/// A 512 x 512 frame with straight (non-premultiplied) RGBA pixels, top row first.
public struct RGBAFrame {
    public var pixels: [UInt8]
    public var width: Int
    public var height: Int
    public var durationMs: Int

    public init(pixels: [UInt8], width: Int, height: Int, durationMs: Int) {
        self.pixels = pixels
        self.width = width
        self.height = height
        self.durationMs = durationMs
    }
}

public struct RenderStyle: Sendable, Equatable {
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

/// Turns source pictures into sticker frames in two steps: the "base" sticker (crop, shape or
/// cut-out subject, white border) and the final frame (movement and caption on top).
public final class StickerRenderer {
    public let size: Int
    public let style: RenderStyle
    private let captionImage: CGImage?
    private let canvas: CGContext
    private let work: CGContext
    private lazy var cutout = SubjectCutout()

    public init(style: RenderStyle, size: Int = StickerLimits.canvasSize) throws {
        guard let canvas = CaptionRenderer.makeContext(size: size),
              let work = CaptionRenderer.makeContext(size: size) else {
            throw StickerError.imageExportFailed
        }
        self.size = size
        self.style = style
        self.canvas = canvas
        self.work = work
        canvas.interpolationQuality = .high
        work.interpolationQuality = .high
        if let caption = style.caption, !caption.isEmpty {
            captionImage = CaptionRenderer.render(caption, size: size)
        } else {
            captionImage = nil
        }
    }

    private var fullRect: CGRect { CGRect(x: 0, y: 0, width: size, height: size) }

    /// Margin kept around the picture so the white border fits inside the canvas.
    private var inset: CGFloat {
        let side = CGFloat(size)
        if style.outline { return side * 0.016 + borderWidth / 2 }
        return style.shape == .square ? 0 : side * 0.008
    }

    private var borderWidth: CGFloat { CGFloat(size) * 0.026 }

    private func shapePath(in rect: CGRect) -> CGPath {
        let side = rect.width
        switch style.shape {
        case .square:
            let radius = style.outline ? side * 0.05 : 0
            if radius > 0 {
                return CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil)
            }
            return CGPath(rect: rect, transform: nil)
        case .rounded:
            let radius = side * 0.2
            return CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil)
        case .circle:
            return CGPath(ellipseIn: rect, transform: nil)
        case .subject:
            return CGPath(rect: rect, transform: nil)
        }
    }

    /// Converts a top-left-origin rect to the y-up space of the contexts.
    private func flipped(_ rect: CGRect) -> CGRect {
        CGRect(x: rect.minX, y: CGFloat(size) - rect.maxY, width: rect.width, height: rect.height)
    }

    /// The source cropped to the square, without shape or border.
    public func croppedSquare(of source: CGImage) -> CGImage? {
        let sourceSize = CGSize(width: source.width, height: source.height)
        work.clear(fullRect)
        let target = style.crop.drawRect(sourceSize: sourceSize, in: fullRect)
        work.draw(source, in: flipped(target))
        return work.makeImage()
    }

    /// The sticker without movement or caption: crop, then shape or cut-out, then border.
    public func baseSticker(from source: CGImage) -> CGImage? {
        if style.shape == .subject {
            guard let square = croppedSquare(of: source) else { return nil }
            let subject = (try? cutout.cutout(square)) ?? nil
            guard let subject else {
                // No subject found in this frame: fall back to a rounded sticker.
                return roundedFallback(square)
            }
            if style.outline {
                return cutout.outlined(subject, width: borderWidth * 0.75) ?? subject
            }
            return subject
        }

        let sourceSize = CGSize(width: source.width, height: source.height)
        let content = fullRect.insetBy(dx: inset, dy: inset)
        let path = shapePath(in: content)
        work.clear(fullRect)
        work.saveGState()
        work.addPath(path)
        work.clip()
        let target = style.crop.drawRect(sourceSize: sourceSize, in: content)
        work.draw(source, in: flipped(target))
        work.restoreGState()
        if style.outline {
            work.saveGState()
            work.addPath(path)
            work.setLineWidth(borderWidth)
            work.setStrokeColor(CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 1))
            work.strokePath()
            work.restoreGState()
        }
        return work.makeImage()
    }

    private func roundedFallback(_ square: CGImage) -> CGImage? {
        let content = fullRect.insetBy(dx: inset, dy: inset)
        let radius = content.width * 0.2
        let path = CGPath(roundedRect: content, cornerWidth: radius, cornerHeight: radius, transform: nil)
        work.clear(fullRect)
        work.saveGState()
        work.addPath(path)
        work.clip()
        work.draw(square, in: content)
        work.restoreGState()
        return work.makeImage()
    }

    /// Draws the base sticker with the given movement, adds the caption and returns the pixels.
    public func frame(base: CGImage?, motion: MotionState = .identity, durationMs: Int) -> RGBAFrame {
        compose(base: base, motion: motion)
        return RGBAFrame(pixels: straightPixels(), width: size, height: size, durationMs: durationMs)
    }

    /// The final frame as an image, for previews and thumbnails.
    public func frameImage(base: CGImage?, motion: MotionState = .identity) -> CGImage? {
        compose(base: base, motion: motion)
        return canvas.makeImage()
    }

    private func compose(base: CGImage?, motion: MotionState) {
        canvas.clear(fullRect)
        if let base {
            canvas.saveGState()
            let center = CGFloat(size) / 2
            canvas.translateBy(x: center, y: center + CGFloat(motion.offsetY) * CGFloat(size))
            canvas.rotate(by: CGFloat(motion.rotation))
            canvas.scaleBy(x: CGFloat(motion.scale), y: CGFloat(motion.scale))
            canvas.translateBy(x: -center, y: -center)
            canvas.draw(base, in: fullRect)
            canvas.restoreGState()
        }
        if let captionImage {
            canvas.draw(captionImage, in: fullRect)
        }
    }

    /// Copies the canvas into straight-alpha RGBA, which is what libwebp expects.
    private func straightPixels() -> [UInt8] {
        let count = size * size * 4
        var pixels = [UInt8](repeating: 0, count: count)
        guard let data = canvas.data else { return pixels }
        let rowBytes = canvas.bytesPerRow
        let source = data.bindMemory(to: UInt8.self, capacity: rowBytes * size)
        pixels.withUnsafeMutableBufferPointer { destination in
            for row in 0..<size {
                let sourceRow = source + row * rowBytes
                let destinationRow = row * size * 4
                for column in 0..<size {
                    let s = column * 4
                    let d = destinationRow + s
                    let alpha = Int(sourceRow[s + 3])
                    if alpha == 0 {
                        continue // already zero: transparent pixels compress best as black
                    } else if alpha == 255 {
                        destination[d] = sourceRow[s]
                        destination[d + 1] = sourceRow[s + 1]
                        destination[d + 2] = sourceRow[s + 2]
                        destination[d + 3] = 255
                    } else {
                        destination[d] = UInt8(min(255, (Int(sourceRow[s]) * 255 + alpha / 2) / alpha))
                        destination[d + 1] = UInt8(min(255, (Int(sourceRow[s + 1]) * 255 + alpha / 2) / alpha))
                        destination[d + 2] = UInt8(min(255, (Int(sourceRow[s + 2]) * 255 + alpha / 2) / alpha))
                        destination[d + 3] = UInt8(alpha)
                    }
                }
            }
        }
        return pixels
    }
}
