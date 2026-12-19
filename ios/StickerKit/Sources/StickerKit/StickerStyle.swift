import CoreGraphics
import Foundation

/// Which part of the source fills the square sticker.
public struct CropSpec: Codable, Hashable, Sendable {
    /// Point of the source (0...1, from the top-left corner) placed at the centre of the sticker.
    public var centerX: Double
    public var centerY: Double
    /// 1 means the shorter side of the source exactly fills the square.
    public var zoom: Double

    public static let maxZoom: Double = 5

    public init(centerX: Double = 0.5, centerY: Double = 0.5, zoom: Double = 1) {
        self.centerX = centerX
        self.centerY = centerY
        self.zoom = zoom
    }

    /// The same crop, limited so that the source always covers the whole square.
    public func clamped(sourceSize: CGSize) -> CropSpec {
        guard sourceSize.width > 0, sourceSize.height > 0 else { return self }
        var result = self
        result.zoom = min(Self.maxZoom, max(1, zoom))
        let shorter = min(sourceSize.width, sourceSize.height)
        // Fraction of each side that is visible in the square.
        let visibleX = Double(shorter / sourceSize.width) / result.zoom
        let visibleY = Double(shorter / sourceSize.height) / result.zoom
        result.centerX = min(1 - visibleX / 2, max(visibleX / 2, centerX))
        result.centerY = min(1 - visibleY / 2, max(visibleY / 2, centerY))
        return result
    }

    /// Where the whole source is drawn, in a top-left-origin space, so that the crop fills `square`.
    public func drawRect(sourceSize: CGSize, in square: CGRect) -> CGRect {
        let crop = clamped(sourceSize: sourceSize)
        let shorter = min(sourceSize.width, sourceSize.height)
        guard shorter > 0 else { return square }
        let scale = square.width / shorter * CGFloat(crop.zoom)
        let width = sourceSize.width * scale
        let height = sourceSize.height * scale
        return CGRect(
            x: square.midX - CGFloat(crop.centerX) * width,
            y: square.midY - CGFloat(crop.centerY) * height,
            width: width,
            height: height
        )
    }
}

public enum StickerShape: String, Codable, CaseIterable, Sendable {
    case square
    case rounded
    case circle
    /// Only the main subject, cut out with Vision.
    case subject
}

public enum CaptionPosition: String, Codable, CaseIterable, Sendable {
    case top
    case middle
    case bottom
}

public enum CaptionStyle: String, Codable, CaseIterable, Sendable {
    /// White text with a black outline.
    case white
    /// Yellow text with a black outline.
    case yellow
    /// Black text on a white label.
    case label
}

public struct Caption: Codable, Hashable, Sendable {
    public var text: String
    public var position: CaptionPosition
    public var style: CaptionStyle

    public init(text: String, position: CaptionPosition = .bottom, style: CaptionStyle = .white) {
        self.text = text
        self.position = position
        self.style = style
    }

    public var isEmpty: Bool {
        text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }
}

/// Movement given to still pictures. WhatsApp packs cannot mix still and animated stickers,
/// so every StickerIt sticker is animated, pictures included.
public enum ImageMotion: String, Codable, CaseIterable, Sendable {
    /// Barely visible breathing.
    case breathe
    /// Grows with the loudness of the sound.
    case pulse
    case wobble
    case bounce

    public func state(at time: Double, level: Float) -> MotionState {
        switch self {
        case .breathe:
            let scale = 0.965 + 0.035 * cos(2 * Double.pi * time / 2.0)
            return MotionState(scale: scale, rotation: 0, offsetY: 0)
        case .pulse:
            let scale = 0.88 + 0.12 * Double(max(0, min(1, level)))
            return MotionState(scale: scale, rotation: 0, offsetY: 0)
        case .wobble:
            return MotionState(scale: 0.9, rotation: 0.07 * sin(2 * Double.pi * time / 1.1), offsetY: 0)
        case .bounce:
            return MotionState(scale: 0.88, rotation: 0, offsetY: 0.05 * abs(sin(Double.pi * time / 0.55)))
        }
    }
}

/// Transform applied around the centre of the sticker.
public struct MotionState: Sendable, Equatable {
    public var scale: Double
    /// Radians, counter-clockwise.
    public var rotation: Double
    /// Upward offset as a fraction of the sticker size.
    public var offsetY: Double

    public init(scale: Double, rotation: Double, offsetY: Double) {
        self.scale = scale
        self.rotation = rotation
        self.offsetY = offsetY
    }

    public static let identity = MotionState(scale: 1, rotation: 0, offsetY: 0)
}

/// Look of the animated sound wave used when a sound has no picture.
public enum WaveformStyle: String, Codable, CaseIterable, Sendable {
    case coral
    case light
    case dark
}
