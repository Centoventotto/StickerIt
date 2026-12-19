import CoreGraphics
import CoreText
import Foundation

/// Draws a caption as glyph outlines, so the stroke is even and the result is the same on
/// every device.
public enum CaptionRenderer {
    /// A transparent square image with the caption, or nil for an empty caption.
    public static func render(_ caption: Caption, size: Int) -> CGImage? {
        let text = caption.text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, let context = makeContext(size: size) else { return nil }
        draw(caption, text: text, in: context, size: size)
        return context.makeImage()
    }

    static func makeContext(size: Int) -> CGContext? {
        CGContext(
            data: nil,
            width: size,
            height: size,
            bitsPerComponent: 8,
            bytesPerRow: size * 4,
            space: CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        )
    }

    private struct Layout {
        var lines: [CGPath]
        var widths: [CGFloat]
        var ascent: CGFloat
        var descent: CGFloat
        var fontSize: CGFloat
    }

    private static func font(size: CGFloat) -> CTFont {
        CTFontCreateUIFontForLanguage(.emphasizedSystem, size, nil)
            ?? CTFontCreateWithName("Helvetica-Bold" as CFString, size, nil)
    }

    private static func makeLayout(_ text: String, size: Int) -> Layout {
        let canvas = CGFloat(size)
        let maxWidth = canvas * 0.84
        var fontSize = canvas * 0.125
        let minimum = canvas * 0.06
        while true {
            let currentFont = font(size: fontSize)
            let lines = breakLines(text, font: currentFont, maxWidth: maxWidth)
            if lines.count <= 2 || fontSize <= minimum {
                var paths: [CGPath] = []
                var widths: [CGFloat] = []
                for line in lines.prefix(3) {
                    paths.append(glyphPath(of: line, fallbackFont: currentFont))
                    let width = CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil)) - CGFloat(CTLineGetTrailingWhitespaceWidth(line))
                    widths.append(width)
                }
                return Layout(
                    lines: paths,
                    widths: widths,
                    ascent: CTFontGetAscent(currentFont),
                    descent: CTFontGetDescent(currentFont),
                    fontSize: fontSize
                )
            }
            fontSize -= canvas * 0.006
        }
    }

    private static func breakLines(_ text: String, font: CTFont, maxWidth: CGFloat) -> [CTLine] {
        let attributes: [NSAttributedString.Key: Any] = [
            NSAttributedString.Key(kCTFontAttributeName as String): font,
        ]
        let string = NSAttributedString(string: text, attributes: attributes)
        let framesetter = CTFramesetterCreateWithAttributedString(string)
        let path = CGPath(rect: CGRect(x: 0, y: 0, width: maxWidth, height: 100_000), transform: nil)
        let frame = CTFramesetterCreateFrame(framesetter, CFRange(location: 0, length: 0), path, nil)
        return (CTFrameGetLines(frame) as? [CTLine]) ?? []
    }

    private static func glyphPath(of line: CTLine, fallbackFont: CTFont) -> CGPath {
        let path = CGMutablePath()
        let runs = (CTLineGetGlyphRuns(line) as? [CTRun]) ?? []
        for run in runs {
            let attributes = CTRunGetAttributes(run) as NSDictionary
            var runFont = fallbackFont
            if let value = attributes[kCTFontAttributeName as String] {
                runFont = value as! CTFont
            }
            let count = CTRunGetGlyphCount(run)
            guard count > 0 else { continue }
            var glyphs = [CGGlyph](repeating: 0, count: count)
            var positions = [CGPoint](repeating: .zero, count: count)
            CTRunGetGlyphs(run, CFRange(location: 0, length: 0), &glyphs)
            CTRunGetPositions(run, CFRange(location: 0, length: 0), &positions)
            for index in 0..<count {
                if let glyph = CTFontCreatePathForGlyph(runFont, glyphs[index], nil) {
                    path.addPath(glyph, transform: CGAffineTransform(translationX: positions[index].x, y: positions[index].y))
                }
            }
        }
        return path
    }

    /// Draws the caption in a y-up context of `size` points.
    static func draw(_ caption: Caption, text: String, in context: CGContext, size: Int) {
        let canvas = CGFloat(size)
        let layout = makeLayout(text, size: size)
        guard !layout.lines.isEmpty else { return }

        let lineHeight = (layout.ascent + layout.descent) * 1.04
        let blockHeight = lineHeight * CGFloat(layout.lines.count)
        let margin = canvas * 0.07
        let blockTop: CGFloat // y of the top edge of the text block, y-up
        switch caption.position {
        case .top: blockTop = canvas - margin
        case .middle: blockTop = (canvas + blockHeight) / 2
        case .bottom: blockTop = margin + blockHeight
        }

        let combined = CGMutablePath()
        for (index, line) in layout.lines.enumerated() {
            let baseline = blockTop - layout.ascent - CGFloat(index) * lineHeight
            let x = (canvas - layout.widths[index]) / 2
            combined.addPath(line, transform: CGAffineTransform(translationX: x, y: baseline))
        }

        context.saveGState()
        context.setLineJoin(.round)
        context.setLineCap(.round)
        switch caption.style {
        case .white, .yellow:
            context.addPath(combined)
            context.setLineWidth(layout.fontSize * 0.2)
            context.setStrokeColor(CGColor(srgbRed: 0, green: 0, blue: 0, alpha: 1))
            context.strokePath()
            context.addPath(combined)
            if caption.style == .white {
                context.setFillColor(CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 1))
            } else {
                context.setFillColor(CGColor(srgbRed: 1, green: 0.84, blue: 0.04, alpha: 1))
            }
            context.fillPath()
        case .label:
            let bounds = combined.boundingBoxOfPath.insetBy(dx: -layout.fontSize * 0.45, dy: -layout.fontSize * 0.3)
            let radius = min(bounds.height / 2, layout.fontSize * 0.5)
            context.addPath(CGPath(roundedRect: bounds, cornerWidth: radius, cornerHeight: radius, transform: nil))
            context.setFillColor(CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 0.97))
            context.fillPath()
            context.addPath(combined)
            context.setFillColor(CGColor(srgbRed: 0.07, green: 0.07, blue: 0.07, alpha: 1))
            context.fillPath()
        }
        context.restoreGState()
    }
}
