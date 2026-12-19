import StickerKit
import SwiftUI

/// Waveform that scrolls under a fixed selection window. The window always shows the chosen
/// duration; dragging moves the start of the clip.
struct WaveformTimeline: View {
    let waveform: Waveform
    let totalDuration: Double
    @Binding var start: Double
    let duration: Double
    /// Position of playback inside the clip, in seconds.
    var playhead: Double?
    var onEditingChanged: (Bool) -> Void = { _ in }

    @State private var dragOrigin: Double?

    private let margin: CGFloat = 22
    private let barWidth: CGFloat = 2
    private let barGap: CGFloat = 1.5

    var body: some View {
        GeometryReader { geometry in
            let width = geometry.size.width
            let height = geometry.size.height
            let windowWidth = max(1, width - margin * 2)
            let pointsPerSecond = windowWidth / CGFloat(max(duration, 0.1))

            ZStack(alignment: .topLeading) {
                Canvas { context, size in
                    let step = barWidth + barGap
                    let originTime = start - Double(margin / pointsPerSecond)
                    let selectionStart = start
                    let selectionEnd = start + duration
                    var x: CGFloat = 0
                    while x < size.width {
                        let t0 = originTime + Double(x / pointsPerSecond)
                        let t1 = originTime + Double((x + step) / pointsPerSecond)
                        if t1 > 0 && t0 < totalDuration {
                            let peak = waveform.peaks.isEmpty ? 0.12 : CGFloat(waveform.peak(from: max(0, t0), to: min(totalDuration, t1)))
                            let barHeight = max(2, peak * (size.height - 16))
                            let rect = CGRect(x: x, y: (size.height - barHeight) / 2, width: barWidth, height: barHeight)
                            let inside = t0 >= selectionStart - 0.001 && t1 <= selectionEnd + 0.001
                            context.fill(
                                Path(roundedRect: rect, cornerRadius: barWidth / 2),
                                with: .color(inside ? Color.accentColor : Color(.tertiaryLabel))
                            )
                        }
                        x += step
                    }
                }

                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .strokeBorder(Color.accentColor, lineWidth: 2.5)
                    .frame(width: windowWidth, height: height)
                    .offset(x: margin)
                    .allowsHitTesting(false)

                if let playhead {
                    Rectangle()
                        .fill(Color.primary)
                        .frame(width: 2, height: height - 8)
                        .offset(x: margin + CGFloat(playhead / max(duration, 0.1)) * windowWidth - 1, y: 4)
                        .allowsHitTesting(false)
                }
            }
            .contentShape(Rectangle())
            .gesture(
                DragGesture(minimumDistance: 2)
                    .onChanged { value in
                        if dragOrigin == nil {
                            dragOrigin = start
                            onEditingChanged(true)
                        }
                        let delta = -Double(value.translation.width / pointsPerSecond)
                        start = clampedStart((dragOrigin ?? start) + delta)
                    }
                    .onEnded { _ in
                        dragOrigin = nil
                        onEditingChanged(false)
                    }
            )
        }
        .accessibilityElement()
        .accessibilityLabel("Parte selezionata")
        .accessibilityValue("da \(Format.clock(start)) a \(Format.clock(start + duration))")
        .accessibilityAdjustableAction { direction in
            let stepSeconds = max(0.1, duration / 4)
            switch direction {
            case .increment: start = clampedStart(start + stepSeconds)
            case .decrement: start = clampedStart(start - stepSeconds)
            @unknown default: break
            }
            onEditingChanged(false)
        }
    }

    private func clampedStart(_ value: Double) -> Double {
        min(max(0, totalDuration - duration), max(0, value))
    }
}

/// The whole track at a glance; tapping or dragging jumps there.
struct WaveformOverview: View {
    let waveform: Waveform
    let totalDuration: Double
    @Binding var start: Double
    let duration: Double
    var onEditingChanged: (Bool) -> Void = { _ in }

    @State private var isDragging = false

    var body: some View {
        GeometryReader { geometry in
            let width = geometry.size.width
            let total = max(totalDuration, 0.1)
            ZStack(alignment: .leading) {
                Canvas { context, size in
                    let step: CGFloat = 3
                    var x: CGFloat = 0
                    while x < size.width {
                        let t0 = Double(x / size.width) * total
                        let t1 = Double((x + step) / size.width) * total
                        let peak = waveform.peaks.isEmpty ? 0.15 : CGFloat(waveform.peak(from: t0, to: t1))
                        let barHeight = max(1.5, peak * size.height)
                        context.fill(
                            Path(CGRect(x: x, y: (size.height - barHeight) / 2, width: 2, height: barHeight)),
                            with: .color(Color(.tertiaryLabel))
                        )
                        x += step
                    }
                }
                RoundedRectangle(cornerRadius: 4, style: .continuous)
                    .fill(Color.accentColor.opacity(0.22))
                    .overlay(
                        RoundedRectangle(cornerRadius: 4, style: .continuous)
                            .strokeBorder(Color.accentColor, lineWidth: 1.5)
                    )
                    .frame(width: max(6, CGFloat(duration / total) * width))
                    .offset(x: CGFloat(start / total) * width)
                    .allowsHitTesting(false)
            }
            .contentShape(Rectangle())
            .gesture(
                DragGesture(minimumDistance: 0)
                    .onChanged { value in
                        if !isDragging {
                            isDragging = true
                            onEditingChanged(true)
                        }
                        let time = Double(value.location.x / width) * total - duration / 2
                        start = min(max(0, totalDuration - duration), max(0, time))
                    }
                    .onEnded { _ in
                        isDragging = false
                        onEditingChanged(false)
                    }
            )
        }
        .accessibilityHidden(true)
    }
}
