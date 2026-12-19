import CoreGraphics
import Foundation

/// An animated sound wave, used as the picture of stickers made from a sound alone.
public enum WaveformVisual {
    public static let barCount = 9

    public struct Palette {
        public var background: CGColor
        public var bars: CGColor
    }

    public static func palette(_ style: WaveformStyle) -> Palette {
        switch style {
        case .coral:
            return Palette(background: CGColor(srgbRed: 0.941, green: 0.306, blue: 0.216, alpha: 1),
                           bars: CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 1))
        case .light:
            return Palette(background: CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 1),
                           bars: CGColor(srgbRed: 0.941, green: 0.306, blue: 0.216, alpha: 1))
        case .dark:
            return Palette(background: CGColor(srgbRed: 0.11, green: 0.11, blue: 0.118, alpha: 1),
                           bars: CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 1))
        }
    }

    /// Heights (0...1) of the bars at `time`; `level` returns the loudness (0...1) at a time.
    public static func barLevels(at time: Double, level: (Double) -> Float) -> [Float] {
        let center = Double(barCount - 1) / 2
        return (0..<barCount).map { index in
            let distance = (Double(index) - center) / center
            let weight = 0.55 + 0.45 * cos(distance * Double.pi / 2)
            let sample = level(time + (Double(index) - center) * 0.045)
            return Float(weight) * (0.22 + 0.78 * max(0, min(1, sample)))
        }
    }

    /// Draws the wave into a y-up context covering `rect`.
    public static func draw(levels: [Float], style: WaveformStyle, in context: CGContext, rect: CGRect) {
        let colors = palette(style)
        context.saveGState()
        context.setFillColor(colors.background)
        context.fill(rect)

        let count = CGFloat(levels.count)
        guard count > 0 else {
            context.restoreGState()
            return
        }
        let barWidth = rect.width * 0.062
        let gap = rect.width * 0.036
        let totalWidth = count * barWidth + (count - 1) * gap
        let maxHeight = rect.height * 0.56
        var x = rect.midX - totalWidth / 2
        context.setFillColor(colors.bars)
        for level in levels {
            let height = max(barWidth, maxHeight * CGFloat(level))
            let bar = CGRect(x: x, y: rect.midY - height / 2, width: barWidth, height: height)
            context.addPath(CGPath(roundedRect: bar, cornerWidth: barWidth / 2, cornerHeight: barWidth / 2, transform: nil))
            x += barWidth + gap
        }
        context.fillPath()
        context.restoreGState()
    }

    /// A square picture of the wave.
    public static func image(levels: [Float], style: WaveformStyle, size: Int) -> CGImage? {
        guard let context = CaptionRenderer.makeContext(size: size) else { return nil }
        draw(levels: levels, style: style, in: context, rect: CGRect(x: 0, y: 0, width: size, height: size))
        return context.makeImage()
    }
}
