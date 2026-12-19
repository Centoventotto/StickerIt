import Foundation
import StickerKit

enum Format {
    private static let italian = Locale(identifier: "it_IT")

    /// "5,0 s"
    static func seconds(_ value: Double) -> String {
        value.formatted(.number.precision(.fractionLength(1)).locale(italian)) + " s"
    }

    /// "1:05,3"
    static func clock(_ value: Double) -> String {
        let clamped = max(0, value)
        let tenths = Int((clamped * 10).rounded())
        let minutes = tenths / 600
        let rest = tenths % 600
        let secondsPart = rest / 10
        let decimal = rest % 10
        return String(format: "%d:%02d,%d", minutes, secondsPart, decimal)
    }

    /// "312 KB"
    static func bytes(_ count: Int) -> String {
        ByteCountFormatter.string(fromByteCount: Int64(count), countStyle: .file)
    }

    static func stickerCount(_ count: Int) -> String {
        count == 1 ? "1 sticker" : "\(count) sticker"
    }

    static func decibels(_ value: Double) -> String {
        let rounded = (value * 2).rounded() / 2
        if abs(rounded) < 0.05 { return "0 dB" }
        let number = rounded.formatted(.number.precision(.fractionLength(0...1)).locale(italian))
        return (rounded > 0 ? "+" : "") + number + " dB"
    }
}

extension Waveform {
    /// Highest peak between two times, for drawing bars wider than one bucket.
    func peak(from start: Double, to end: Double) -> Float {
        guard !peaks.isEmpty, end > start else { return peak(at: start) }
        let first = max(0, Int(start * bucketsPerSecond))
        let last = min(peaks.count - 1, Int(end * bucketsPerSecond))
        guard first <= last else { return peak(at: start) }
        var value: Float = 0
        for index in first...last where peaks[index] > value { value = peaks[index] }
        return value
    }

    /// Start of the loudest stretch of `length` seconds, to open long songs on the chorus.
    func loudestStart(length: Double) -> Double {
        guard duration > length * 1.5, !peaks.isEmpty, bucketsPerSecond > 0 else { return 0 }
        let window = max(1, Int(length * bucketsPerSecond))
        guard peaks.count > window else { return 0 }
        var sum: Float = peaks[0..<window].reduce(0) { $0 + $1 * $1 }
        var best = sum
        var bestIndex = 0
        for index in window..<peaks.count {
            sum += peaks[index] * peaks[index] - peaks[index - window] * peaks[index - window]
            if sum > best * 1.02 {
                best = sum
                bestIndex = index - window + 1
            }
        }
        return Double(bestIndex) / bucketsPerSecond
    }
}

extension ImageMotion {
    var title: String {
        switch self {
        case .breathe: return "Respiro"
        case .pulse: return "Al ritmo"
        case .wobble: return "Oscilla"
        case .bounce: return "Salta"
        }
    }
}

extension StickerShape {
    var title: String {
        switch self {
        case .square: return "Quadrato"
        case .rounded: return "Arrotondato"
        case .circle: return "Cerchio"
        case .subject: return "Soggetto"
        }
    }

    var symbol: String {
        switch self {
        case .square: return "square"
        case .rounded: return "app"
        case .circle: return "circle"
        case .subject: return "person.crop.square"
        }
    }
}

extension CaptionPosition {
    var title: String {
        switch self {
        case .top: return "In alto"
        case .middle: return "Al centro"
        case .bottom: return "In basso"
        }
    }
}

extension CaptionStyle {
    var title: String {
        switch self {
        case .white: return "Bianco"
        case .yellow: return "Giallo"
        case .label: return "Etichetta"
        }
    }
}

extension WaveformStyle {
    var title: String {
        switch self {
        case .coral: return "Corallo"
        case .light: return "Chiaro"
        case .dark: return "Scuro"
        }
    }
}
